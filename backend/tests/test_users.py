"""Managing accounts: who can create, change and reset whom.

These rules stop anyone giving themselves or others more power.
"""

import pytest

from app.models.user import User, UserRole
from app.services import security


def new_user(client, role, email):
    return client.post("/api/v1/users", json={
        "email": email, "full_name": "New Person", "role": role, "password": "a-good-password",
    })


@pytest.fixture
def people(make_user):
    return {
        "super": make_user(UserRole.SUPER_ADMIN, email="owner@example.com"),
        "admin": make_user(UserRole.ADMIN, email="admin@example.com"),
        "admin2": make_user(UserRole.ADMIN, email="admin2@example.com"),
        "supervisor": make_user(UserRole.SUPERVISOR, email="sup@example.com"),
        "employee": make_user(UserRole.EMPLOYEE, email="emp@example.com"),
    }


@pytest.mark.parametrize(
    ("actor", "role", "status"),
    [
        ("super", "admin", 201),
        ("super", "supervisor", 201),
        ("super", "super_admin", 403),
        ("admin", "supervisor", 201),
        ("admin", "employee", 201),
        ("admin", "admin", 403),
        ("admin", "super_admin", 403),
        ("supervisor", "employee", 403),
        ("employee", "employee", 403),
    ],
)
def test_who_can_create_whom(client, people, actor, role, status):
    client.as_user(people[actor])
    assert new_user(client, role, f"new-{actor}-{role}@example.com").status_code == status


def test_new_accounts_must_change_password_and_emails_are_unique(client, people):
    client.as_user(people["admin"])
    created = new_user(client, "supervisor", "Fresh@Example.com").json()
    assert created["email"] == "fresh@example.com" and created["must_change_password"] is True
    assert new_user(client, "employee", "FRESH@example.com").status_code == 409


def test_admin_cannot_promote_anyone_to_admin(client, people):
    client.as_user(people["admin"])
    response = client.patch(f"/api/v1/users/{people['supervisor'].id}", json={"role": "admin"})
    assert response.status_code == 403


def test_admin_cannot_change_other_admins_or_the_super_admin(client, people):
    client.as_user(people["admin"])
    assert client.patch(f"/api/v1/users/{people['admin2'].id}", json={"full_name": "Hacked"}).status_code == 403
    # The super admin is invisible to admins.
    assert client.patch(f"/api/v1/users/{people['super'].id}", json={"is_active": False}).status_code == 404
    assert all(u["role"] != "super_admin" for u in client.get("/api/v1/users").json())


def test_nobody_changes_their_own_account_here(client, people):
    for who in ("super", "admin"):
        client.as_user(people[who])
        response = client.patch(f"/api/v1/users/{people[who].id}", json={"role": "employee"})
        assert response.status_code == 409


def test_role_change_and_deactivation_sign_the_person_out(db, client, people):
    client.as_user(people["super"])
    sup_id = people["supervisor"].id
    before = people["supervisor"].token_version

    assert client.patch(f"/api/v1/users/{sup_id}", json={"role": "employee"}).status_code == 200
    db.expire_all()
    after_role = db.get(User, sup_id).token_version
    assert after_role == before + 1

    assert client.patch(f"/api/v1/users/{sup_id}", json={"is_active": False}).status_code == 200
    db.expire_all()
    assert db.get(User, sup_id).token_version == after_role + 1


def test_password_reset_rules(db, client, people):
    client.as_user(people["admin"])
    url = "/api/v1/users/{}/reset-password"
    assert client.post(url.format(people["admin2"].id), json={"password": "x" * 10}).status_code == 403
    assert client.post(url.format(people["super"].id), json={"password": "x" * 10}).status_code == 404
    assert client.post(url.format(people["admin"].id), json={"password": "x" * 10}).status_code == 404

    response = client.post(url.format(people["employee"].id), json={"password": "temporary-pass"})
    assert response.status_code == 200 and response.json()["must_change_password"] is True
    db.expire_all()
    employee = db.get(User, people["employee"].id)
    assert security.verify_password("temporary-pass", employee.password_hash)


def test_staff_lists_are_for_managers(client, people):
    for who, status in (("supervisor", 403), ("employee", 403), ("admin", 200)):
        client.as_user(people[who])
        assert client.get("/api/v1/users").status_code == status

    # Supervisors may look up people to assign, but not admins.
    client.as_user(people["supervisor"])
    roles = {u["role"] for u in client.get("/api/v1/users/directory?roles=admin&roles=supervisor").json()}
    assert roles == {"supervisor"}
    client.as_user(people["employee"])
    assert client.get("/api/v1/users/directory").status_code == 403


def test_only_managers_change_clients(client, people):
    client.as_user(people["supervisor"])
    assert client.post("/api/v1/clients", json={"name": "Acme"}).status_code == 403
    client.as_user(people["admin"])
    created = client.post("/api/v1/clients", json={"name": "Acme", "email": "info@acme.example.com"})
    assert created.status_code == 201
    assert client.post("/api/v1/clients", json={"name": "Acme"}).status_code == 409
