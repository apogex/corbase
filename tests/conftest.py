"""Shared pytest fixtures protecting live database ingest_log rows during integration tests."""

from __future__ import annotations

from unittest.mock import patch

import pytest


@pytest.fixture(autouse=True)
def _skip_live_ingest_log_pruning():
    """Prevent test ingest runs from evicting pre-existing ingest_log entries."""
    with (
        patch("app.ingest.healthsave.prune_ingest_log", return_value=0),
        patch("app.ingest.xml_import.prune_ingest_log", return_value=0),
    ):
        yield
