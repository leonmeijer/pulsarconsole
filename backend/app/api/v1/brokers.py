"""Broker API routes."""

from fastapi import APIRouter, Query, Request

from app.api.deps import BrokerSvc, CurrentApprovedUser
from app.repositories.stats import Measurements
from app.schemas import (
    BrokerConfigResponse,
    BrokerDetailResponse,
    BrokerListResponse,
    BrokerLoadResponse,
    BrokerResponse,
    ClusterInfoResponse,
    HealthResponse,
    LeaderBrokerResponse,
)
from app.services.dashboard import DashboardSnapshot, dashboard_snapshot

router = APIRouter(prefix="/brokers", tags=["Brokers"])


@router.get("", response_model=BrokerListResponse)
async def list_brokers(
    _user: CurrentApprovedUser,
    service: BrokerSvc,
    use_cache: bool = Query(default=True, description="Use cached data"),
) -> BrokerListResponse:
    """List all active brokers."""
    brokers = await service.get_brokers(use_cache=use_cache)
    return BrokerListResponse(
        brokers=[BrokerResponse(**b) for b in brokers],
        total=len(brokers),
    )


@router.get("/cluster", response_model=ClusterInfoResponse)
async def get_cluster_info(_user: CurrentApprovedUser, service: BrokerSvc) -> ClusterInfoResponse:
    """Get overall cluster information."""
    data = await service.get_cluster_info()
    return ClusterInfoResponse(**data)


@router.get("/leader", response_model=LeaderBrokerResponse)
async def get_leader_broker(_user: CurrentApprovedUser, service: BrokerSvc) -> LeaderBrokerResponse:
    """Get the leader broker for the cluster."""
    data = await service.get_leader_broker()
    return LeaderBrokerResponse(**data)


@router.get("/health", response_model=HealthResponse)
async def health_check(
    request: Request, _user: CurrentApprovedUser, service: BrokerSvc
) -> HealthResponse:
    """Perform health check on the Pulsar cluster."""
    data = await service.health_check()
    scheduler = getattr(request.app.state, "scheduler", None)

    # Resolving BrokerSvc already opened and read the CE graph for this request.
    return HealthResponse(
        status=data["status"],
        healthy=data["healthy"],
        details={
            "broker_count": data["broker_count"],
            "database": True,
            "scheduler": bool(scheduler and scheduler.healthy),
        },
    )


@router.get("/overview")
async def overview(user: CurrentApprovedUser, service: BrokerSvc) -> DashboardSnapshot | None:
    """Worker snapshots span all tenants, so only global admins may receive them."""
    if not user.is_global_admin:
        return None
    return await dashboard_snapshot(Measurements(service.session, service.pulsar.environment_id))


@router.get("/capabilities")
async def broker_capabilities(
    _user: CurrentApprovedUser, service: BrokerSvc
) -> dict[str, str | bool | None]:
    """Report only the connected broker's version and topic defaults."""
    try:
        version = await service.pulsar.get_broker_version()
    except Exception:
        version = None
    config = await service.get_runtime_config()

    def flag(key: str) -> bool | None:
        return {"true": True, "false": False}.get(str(config.get(key)).lower())

    return {
        "version": version,
        "scalable": flag("scalableTopicsEnabled"),
        "close_inactive": flag("brokerCloseInactiveTopicsEnabled"),
        "delete_inactive": flag("brokerDeleteInactiveTopicsEnabled"),
    }


@router.get("/config/runtime", response_model=BrokerConfigResponse)
async def get_runtime_config(
    _user: CurrentApprovedUser, service: BrokerSvc
) -> BrokerConfigResponse:
    """Get broker runtime configuration."""
    config = await service.get_runtime_config()
    return BrokerConfigResponse(config=config)


@router.get("/config/internal", response_model=dict)
async def get_internal_config(_user: CurrentApprovedUser, service: BrokerSvc) -> dict:
    """Get broker internal configuration."""
    return await service.get_internal_config()


@router.get("/{broker_url:path}/details", response_model=BrokerDetailResponse)
async def get_broker(
    broker_url: str, _user: CurrentApprovedUser, service: BrokerSvc
) -> BrokerDetailResponse:
    """Get detailed stats for a specific broker."""
    data = await service.get_broker(broker_url)
    return BrokerDetailResponse(**data)


@router.get("/{broker_url:path}/load", response_model=BrokerLoadResponse)
async def get_broker_load(
    broker_url: str, _user: CurrentApprovedUser, service: BrokerSvc
) -> BrokerLoadResponse:
    """Get load data for a specific broker."""
    data = await service.get_broker_load(broker_url)
    return BrokerLoadResponse(**data)
