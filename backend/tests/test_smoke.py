"""The app starts, talks to the database, and protects its API."""


def test_health(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "connected"}


def test_api_needs_sign_in(client):
    assert client.get("/api/v1/portfolio").status_code == 401
    assert client.get("/api/v1/projects/1/insights").status_code == 401
