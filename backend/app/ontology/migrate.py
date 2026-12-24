"""Offline v2.0/v2.1 migration. Stop all writers and back up the CE volume first."""

import asyncio
from uuid import UUID

from app.core.database import GraphSession
from app.core.indentiadb import StoreError
from app.ontology import install
from app.ontology.observations import MODELS, Topology
from app.repositories.stats import Measurements


async def convert(session: GraphSession) -> int:
    db = session.store
    models = {model.__name__: model for model in MODELS}
    catalog = db.iri("measurements")
    query = f"""SELECT ?series ?batch ?time ?n WHERE {{ GRAPH {catalog} {{
        ?series <urn:pc:batch> ?batch . ?batch <urn:pc:at> ?time . ?batch <urn:pc:count> ?n .
    }} }} ORDER BY DESC(?time) ?batch LIMIT 1"""
    converted = 0
    # Always take the first remaining batch, so a restart never skips a page.
    while entries := await db.select(query):
        row = entries[0]
        _, name, identifier = row["series"].rsplit(":", 2)
        env = UUID(identifier)
        graph = db.iri(f"batch:{UUID(row['batch'].rsplit(':', 1)[1])}")
        if (
            name not in models
            or graph != f"<{row['batch']}>"
            or db.iri(f"series:{name}:{env}") != f"<{row['series']}>"
        ):
            raise StoreError("Unexpected legacy series or graph")
        measurements = Measurements(session, env)
        rows = await measurements.legacy_rows(models[name], graph, int(row["n"]))
        await measurements.stage(
            models[name], rows, int(row["time"]), True, Topology(), replace=graph
        )
        session.stats_cache.clear()
        converted += 1
    return converted


async def main():
    async with GraphSession() as session:
        await install(session)
        print(f"Converted and verified {await convert(session)} legacy batches")


if __name__ == "__main__":
    asyncio.run(main())
