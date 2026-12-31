from types import SimpleNamespace

import pytest
from google.genai import errors

import extraction
from extraction import MODELS, Recipe, Step, extract_recipe

GOOD = Recipe(title="Toast", ingredients=[], steps=[Step(instruction="Toast the bread.", ingredients=[])])
NO_STEPS = Recipe(title="Empty", ingredients=[], steps=[])
OUT_OF_QUOTA = errors.ClientError(429, {"error": {"message": "out of quota"}})
OVERLOADED = errors.ServerError(503, {"error": {"message": "overloaded"}})
BAD_KEY = errors.ClientError(403, {"error": {"message": "bad key"}})


def fake_gemini(monkeypatch, replies):
    """Replace Gemini with a list of replies. Returns the models that were called."""
    called = []

    def generate_content(model, **kwargs):
        reply = replies[len(called)]
        called.append(model)
        if isinstance(reply, Exception):
            raise reply
        return SimpleNamespace(parsed=reply)

    fake_client = SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    monkeypatch.setattr(extraction, "client", fake_client)
    return called


@pytest.mark.parametrize("failure", [OUT_OF_QUOTA, OVERLOADED, None, NO_STEPS])
def test_next_model_is_tried_after_a_failure(monkeypatch, failure):
    called = fake_gemini(monkeypatch, [failure, GOOD])
    assert extract_recipe("make toast") == GOOD
    assert called == MODELS[:2]


def test_bad_key_stops_right_away(monkeypatch):
    called = fake_gemini(monkeypatch, [BAD_KEY, GOOD])
    with pytest.raises(errors.ClientError):
        extract_recipe("make toast")
    assert called == MODELS[:1]