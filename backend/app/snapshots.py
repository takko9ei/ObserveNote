import logging
import re
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

SNAPSHOT_NAME = re.compile(r"observenote-[0-9]{8}-[0-9]{6}\.db")
SNAPSHOT_LIMIT = 7
logger = logging.getLogger(__name__)


def create_database_snapshot(database_path: Path, snapshot_dir: Path) -> None:
    try:
        if not database_path.is_file():
            return
        if snapshot_dir.is_symlink():
            raise OSError(f"Snapshot directory is a symlink: {snapshot_dir}")
        snapshot_dir.mkdir(parents=True, exist_ok=True)

        now = datetime.now()
        today = f"observenote-{now:%Y%m%d}-"
        snapshots = sorted(
            path for path in snapshot_dir.iterdir()
            if SNAPSHOT_NAME.fullmatch(path.name) and not path.is_symlink() and path.is_file()
        )
        if not any(path.name.startswith(today) for path in snapshots):
            destination = snapshot_dir / f"observenote-{now:%Y%m%d-%H%M%S}.db"
            source_uri = f"{database_path.resolve().as_uri()}?mode=ro"
            with TemporaryDirectory(prefix=".snapshot-", dir=snapshot_dir) as temp_dir:
                staged = Path(temp_dir) / destination.name
                with closing(sqlite3.connect(source_uri, uri=True)) as source:
                    with closing(sqlite3.connect(staged)) as backup:
                        source.backup(backup)
                staged.replace(destination)
            snapshots.append(destination)

        for expired in sorted(snapshots)[:-SNAPSHOT_LIMIT]:
            expired.unlink(missing_ok=True)
    except (OSError, sqlite3.Error) as error:
        logger.warning("Automatic database snapshot failed: %s", error)
