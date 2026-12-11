"""Tier 1 job source adapters. Every adapter module exposes NAME and fetch(client, config) -> list[Job]."""
from job_sources import (
    arbeitnow,
    ashby,
    greenhouse,
    lever,
    remoteok,
    remotive,
    smartrecruiters,
    weworkremotely,
    workable,
)

SOURCES = {m.NAME: m for m in (remoteok, remotive, arbeitnow, weworkremotely, greenhouse, lever, ashby,
                                smartrecruiters, workable)}
BOARD_SOURCES = {"greenhouse": "greenhouse_boards", "lever": "lever_boards", "ashby": "ashby_boards",
                 "smartrecruiters": "smartrecruiters_boards", "workable": "workable_boards"}
