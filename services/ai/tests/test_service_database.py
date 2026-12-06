"""The running service with a database: /health checks it, and the worker started by the
app's lifespan processes jobs in the background and stops cleanly."""

import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import LOOP, TOKEN, make_settings
from tests.db import DatabaseUrls, SetupDb
from tests.samples import SYLLABI


def client_for(**settings: object) -> TestClient:
    app = create_app(make_settings(**settings))
    # The selector loop, like production (psycopg can't use Windows' Proactor loop).
    return TestClient(app, headers={"X-Internal-Token": TOKEN}, backend_options=LOOP)


def test_health_reports_a_working_database(database_urls: DatabaseUrls) -> None:
    with client_for(database_url=database_urls.test_database_url, worker_enabled=False) as c:
        response = c.get("/health")
    assert response.status_code == 200
    assert (response.json()["status"], response.json()["database"]) == ("ok", "ok")


def test_a_database_problem_is_degraded_but_not_down() -> None:
    # Nothing listens on port 1. Jobs stop, but answers still work: 200, "degraded".
    url = "postgresql://tutor_ai:x@127.0.0.1:1/ai_tutor_test"
    with client_for(database_url=url, worker_enabled=False) as c:
        response = c.get("/health")
    assert response.status_code == 200
    assert (response.json()["status"], response.json()["database"]) == ("degraded", "error")


def test_the_service_runs_jobs_in_the_background(
    database_urls: DatabaseUrls, setup_db: SetupDb, storage_dir: Path
) -> None:
    user = setup_db.user()
    subject = setup_db.subject(user)
    document, _ = setup_db.document(
        user, subject, storage_dir, (SYLLABI / "operating-systems.md").read_bytes(), "md"
    )
    job_id = setup_db.job(user, {"documentId": str(document), "subjectId": str(subject)}, document)
    with client_for(
        database_url=database_urls.test_database_url,
        storage_dir=storage_dir,
        worker_poll_seconds=0.05,
    ):
        deadline = time.monotonic() + 15
        while setup_db.job_row(job_id)["status"] != "SUCCEEDED":
            assert time.monotonic() < deadline, setup_db.job_row(job_id)
            time.sleep(0.05)
    result = setup_db.job_row(job_id)["result"]
    assert result["units"][0]["title"] == "Introduction and Processes"
