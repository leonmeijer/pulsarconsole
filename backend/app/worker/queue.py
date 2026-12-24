"""Durable job slots in a dedicated CE named graph. All times are UTC epochs."""

import json
import re
from dataclasses import asdict, dataclass, replace
from uuid import UUID, uuid4

from app.core.indentiadb import IndentiaDB, literal

PREDICATE = "<urn:pc:jobState>"
LEASE_SECONDS = 180


@dataclass(frozen=True)
class Job:
    name: str
    due: int
    attempts: int = 0
    owner: str = ""
    last_success: int = 0

    def __post_init__(self) -> None:
        if not re.fullmatch(r"[a-z-]+|deliver:[0-9a-f-]{36}", self.name):
            raise ValueError("Invalid job name")
        if self.name.startswith("deliver:"):
            UUID(self.name[8:])

    def triple(self, db: IndentiaDB) -> str:
        value = literal(json.dumps(asdict(self), sort_keys=True, separators=(",", ":")))
        return f"{db.iri('job:' + self.name)} {PREDICATE} {value} ."

    @classmethod
    def delivery(cls, identifier: UUID) -> "Job":
        return cls(f"deliver:{identifier}", 0)


class Queue:
    def __init__(self, db: IndentiaDB) -> None:
        self.db = db
        self.graph = db.iri("jobs")

    async def list_jobs(self) -> list[Job]:
        query = f"SELECT ?s ?state WHERE {{ GRAPH {self.graph} {{ ?s {PREDICATE} ?state }} }} ORDER BY ?s"
        jobs = []
        async for row in self.db.pages(query):
            job = Job(**json.loads(row["state"]))
            if self.db.prefix + "job:" + job.name != row["s"]:
                raise ValueError("Invalid job identity")
            jobs.append(job)
        return jobs

    async def ensure(self, job: Job) -> None:
        await self.db.update(
            f"INSERT {{ GRAPH {self.graph} {{ {job.triple(self.db)} }} }} "
            f"WHERE {{ FILTER NOT EXISTS {{ GRAPH {self.graph} {{ "
            f"{self.db.iri('job:' + job.name)} {PREDICATE} ?state }} }} }}"
        )

    async def replace(self, old: Job, new: Job | None) -> bool:
        """Only the current owner can finish a job or release its lease."""
        match = f"GRAPH {self.graph} {{ {old.triple(self.db)} }}"
        insert = f"GRAPH {self.graph} {{ {new.triple(self.db)} }}" if new else ""
        return bool(
            await self.db.update(f"DELETE {{ {match} }} INSERT {{ {insert} }} WHERE {{ {match} }}")
        )

    async def claim(self, job: Job, now: int) -> Job | None:
        if job.due > now:
            return None
        lease = replace(job, owner=uuid4().hex, due=now + LEASE_SECONDS)
        return lease if await self.replace(job, lease) else None
