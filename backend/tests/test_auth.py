"""Sign-in: sessions, brute-force limits and account protection.

These use the real authentication (cookie and token checks), not the
signed-in-user shortcut of the `client` fixture.
"""

import pytest
from fastapi.testclient import TestClient

from app.api import auth
from app.main import app
from app.models.user import UserRole
from app.services import security

PASSWORD = "correct horse battery"


@pytest.fixture(autouse=True)
def _reset_limits():
    auth._failed.clear()
    yield
    auth._failed.clear()


@pytest.fixture
def web():
    app.dependency_overrides.clear()
    return TestClient(app)


def _account(make_user, email="sam@example.com"):
    """A supervisor whose password is PASSWORD (commit before signing in)."""
    user = make_user(UserRole.SUPERVISOR, email=email)
    user.password_hash = security.hash_password(PASSWORD)
    return user


@pytest.fixture
def account(make_user):
    return _account(make_user)


def login(web, email, password, ip=None):
    headers = {"CF-Connecting-IP": ip} if ip else {}
    return web.post("/api/v1/auth/login", json={"email": email, "password": password}, headers=headers)


def test_sign_in_sets_a_working_session(db, web, account):
    db.commit()
    response = login(web, "  SAM@example.com ", PASSWORD)
    assert response.status_code == 200, response.text
    assert response.json()["user"]["email"] == "sam@example.com"
    assert "bp_session" in response.cookies

    assert web.get("/api/v1/auth/me").json()["email"] == "sam@example.com"

    web.post("/api/v1/auth/logout")
    web.cookies.clear()
    assert web.get("/api/v1/auth/me").status_code == 401


def test_wrong_password_and_unknown_email_look_the_same(db, web, account, monkeypatch):
    db.commit()
    checks = []
    real_verify = security.verify_password
    monkeypatch.setattr(security, "verify_password", lambda p, h: checks.append(h) or real_verify(p, h))

    wrong = login(web, "sam@example.com", "nope")
    unknown = login(web, "nobody@example.com", "nope")
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    # The unknown email still costs a password check (same response time).
    assert len(checks) == 2


def test_inactive_account_cannot_sign_in(db, web, account):
    account.is_active = False
    db.commit()
    assert login(web, "sam@example.com", PASSWORD).status_code == 401


def test_account_locks_after_repeated_failures(db, web, account):
    db.commit()
    for i in range(auth._MAX_ATTEMPTS):
        # Different addresses: the per-account limit still applies.
        assert login(web, "sam@example.com", "wrong", ip=f"203.0.113.{i}").status_code == 401
    blocked = login(web, "sam@example.com", PASSWORD, ip="198.51.100.1")
    assert blocked.status_code == 429


def test_address_limit_uses_cloudflare_address(db, web, make_user):
    _account(make_user, email="other@example.com")
    db.commit()
    attacker = "203.0.113.50"
    for i in range(auth._MAX_ATTEMPTS):
        # Rotating X-Forwarded-For doesn't help: Cloudflare's header is used.
        response = web.post(
            "/api/v1/auth/login",
            json={"email": f"guess{i}@example.com", "password": "x"},
            headers={"CF-Connecting-IP": attacker, "X-Forwarded-For": f"10.0.0.{i}"},
        )
        assert response.status_code == 401
    assert login(web, "other@example.com", PASSWORD, ip=attacker).status_code == 429
    # Someone else signing in from another address is unaffected.
    assert login(web, "other@example.com", PASSWORD, ip="198.51.100.7").status_code == 200


def test_success_clears_the_account_counter(db, web, account):
    db.commit()
    for _ in range(auth._MAX_ATTEMPTS - 1):
        login(web, "sam@example.com", "wrong", ip="203.0.113.9")
    assert login(web, "sam@example.com", PASSWORD, ip="203.0.113.10").status_code == 200
    assert login(web, "sam@example.com", "wrong", ip="203.0.113.11").status_code == 401
    assert login(web, "sam@example.com", PASSWORD, ip="203.0.113.12").status_code == 200


def test_expired_attempts_are_forgotten(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(auth.time, "monotonic", lambda: now[0])
    auth._record_failure(("email:a@example.com",))
    assert "email:a@example.com" in auth._failed

    now[0] += auth._ATTEMPT_WINDOW_SECONDS + 1
    assert not auth._too_many("email:a@example.com")
    assert "email:a@example.com" not in auth._failed


def test_tracker_sweeps_expired_keys(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(auth.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(auth, "_SWEEP_AT", 50)
    for i in range(50):
        auth._record_failure((f"email:{i}@example.com",))
    now[0] += auth._ATTEMPT_WINDOW_SECONDS + 1
    auth._record_failure(("email:new@example.com",))
    assert list(auth._failed) == ["email:new@example.com"]


def test_changing_password_signs_out_other_sessions(db, account):
    db.commit()
    app.dependency_overrides.clear()
    laptop, phone = TestClient(app), TestClient(app)
    assert login(laptop, "sam@example.com", PASSWORD).status_code == 200
    assert login(phone, "sam@example.com", PASSWORD).status_code == 200

    response = laptop.post("/api/v1/auth/change-password",
                           json={"current_password": PASSWORD, "new_password": "a brand new secret"})
    assert response.status_code == 200, response.text
    assert laptop.get("/api/v1/auth/me").status_code == 200
    assert phone.get("/api/v1/auth/me").status_code == 401


def test_forged_token_is_rejected(web):
    web.cookies.set("bp_session", "not.a.token")
    assert web.get("/api/v1/auth/me").status_code == 401
