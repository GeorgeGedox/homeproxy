"""The checked-in provider catalog and the limits on what it lets reach lego.

`tests/integration/certs/` checks the catalog against the pinned lego.
"""

from pathlib import Path

import pytest

from homeproxy.certs.providers import (
    OFFERED,
    LegoProvider,
    LegoVariable,
    catalog,
    check_paths,
    removed,
    variables,
)

# Names that change how any process, or lego itself, runs.
PROCESS_VARIABLES = {"PATH", "HOME", "TMPDIR", "SSL_CERT_FILE", "SSL_CERT_DIR"}


def test_the_catalog_holds_only_the_offered_providers() -> None:
    assert [p.code for p in catalog()] == list(OFFERED)


def test_no_provider_takes_a_variable_that_changes_how_lego_runs() -> None:
    """A lego bump that documents such a name for a provider must not let it through unseen."""
    names = set().union(*variables().values())

    assert names
    assert not names & PROCESS_VARIABLES
    assert not [name for name in names if name.startswith(("LD_", "LEGO_"))]


@pytest.fixture
def secrets_dir(tmp_path: Path) -> Path:
    """`/data/secrets` with one key file, and a file outside it."""
    (tmp_path / "secrets").mkdir()
    (tmp_path / "secrets" / "tsig.key").write_text('key "lab" {};\n')
    (tmp_path / "outside.key").write_text('key "other" {};\n')
    (tmp_path / "secrets" / "link.key").symlink_to(tmp_path / "outside.key")
    return tmp_path / "secrets"


def test_a_path_variable_may_name_a_file_in_the_secrets_directory(secrets_dir: Path) -> None:
    env = {"DNSUPDATE_TSIG_FILE": str(secrets_dir / "tsig.key"), "DNSUPDATE_ZONES": "example.com"}

    check_paths(env, secrets_dir)


@pytest.mark.parametrize(
    "path",
    [
        pytest.param("{root}/outside.key", id="outside"),
        pytest.param("{root}/secrets/../outside.key", id="dot-dot"),
        pytest.param("{root}/secrets/link.key", id="symlink-out"),
        pytest.param("secrets/tsig.key", id="relative"),
        pytest.param("{root}/secrets", id="the-directory-itself"),
    ],
)
def test_a_path_variable_that_leads_out_of_the_secrets_directory_is_refused(
    secrets_dir: Path, path: str
) -> None:
    """lego would read that file."""
    env = {"DNSUPDATE_TSIG_FILE": path.format(root=secrets_dir.parent)}

    with pytest.raises(ValueError, match="DNSUPDATE_TSIG_FILE must be the path of a file"):
        check_paths(env, secrets_dir)


def test_a_path_variable_may_not_name_secrets_yaml(secrets_dir: Path) -> None:
    env = {"DNSUPDATE_TSIG_GSS_KEYTAB_FILE": str(secrets_dir / "secrets.yaml")}

    with pytest.raises(
        ValueError, match=r"DNSUPDATE_TSIG_GSS_KEYTAB_FILE must not be secrets\.yaml"
    ):
        check_paths(env, secrets_dir)


def provider(code: str, *names: str) -> LegoProvider:
    found = [LegoVariable(name=name, description="") for name in names]
    return LegoProvider(code=code, name=code, credentials=found, options=[])


def test_a_lego_bump_that_removes_a_provider_or_variable_is_reported() -> None:
    old = [provider("route53", "AWS_REGION", "AWS_TTL"), provider("gone", "GONE_KEY")]
    new = [provider("route53", "AWS_REGION", "AWS_NEW"), provider("added")]

    assert removed(old, new) == ["route53 AWS_TTL", "gone"]
