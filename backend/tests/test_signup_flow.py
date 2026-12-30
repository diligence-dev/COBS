from cobs.models.tournament import SignupQuestion, Tournament


async def test_signup_flow_columns(db_session):
    t = Tournament.__table__.c
    q = SignupQuestion.__table__.c
    assert t.signup_flow_enabled.default.arg is False
    assert t.signup_flow_enabled.nullable is False
    assert t.completion_subject.nullable and t.completion_body.nullable
    for dropped in (
        "require_email",
        "payment_enabled",
        "payment_info_de",
        "payment_info_en",
    ):
        assert dropped not in t
    assert q.system_key.nullable
    assert any(
        c.name == "uq_signup_question_system_key"
        for c in SignupQuestion.__table__.constraints
    )
