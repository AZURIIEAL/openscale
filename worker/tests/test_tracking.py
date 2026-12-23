"""use_experiment against a stand-in MLflow (the real one isn't installed for tests)."""

import importlib
import sys
import types

import pytest


class MlflowException(Exception):
    pass


@pytest.fixture
def tracking(monkeypatch):
    """ml.tracking with a fake mlflow whose experiments are `store`; `before_create` runs inside create."""
    fake = types.ModuleType("mlflow")
    fake.store, fake.active, fake.before_create = {}, [], lambda name: None

    class Client:
        def get_experiment_by_name(self, name):
            return fake.store.get(name)

        def create_experiment(self, name, artifact_location):
            fake.before_create(name)
            if name in fake.store:
                raise MlflowException("already exists")
            fake.store[name] = artifact_location

    fake.exceptions = types.SimpleNamespace(MlflowException=MlflowException)
    fake.tracking = types.SimpleNamespace(MlflowClient=Client)
    fake.set_tracking_uri = lambda uri: None
    fake.set_experiment = fake.active.append
    monkeypatch.setitem(sys.modules, "mlflow", fake)
    monkeypatch.delitem(sys.modules, "ml.tracking", raising=False)
    monkeypatch.setenv("MLFLOW_TRACKING_URI", "http://mlflow")
    yield importlib.import_module("ml.tracking"), fake
    sys.modules.pop("ml.tracking", None)


def test_creates_the_experiment_once(tracking):
    module, fake = tracking
    module.use_experiment("openscale/a")
    module.use_experiment("openscale/a")
    assert list(fake.store) == ["openscale/a"] and fake.active == ["openscale/a"] * 2


def test_two_first_models_at_once(tracking):
    module, fake = tracking
    fake.before_create = lambda name: fake.store.setdefault(name, "the other job's")
    module.use_experiment("openscale/a")
    assert fake.active == ["openscale/a"]


def test_other_failures_are_not_hidden(tracking):
    module, fake = tracking

    def broken(name):
        raise MlflowException("disk full")

    fake.before_create = broken
    with pytest.raises(MlflowException, match="disk full"):
        module.use_experiment("openscale/a")
