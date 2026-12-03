import json

from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from .db import DATA_DIR, engine
from .models import Species

SEED_FILE = DATA_DIR / "species_seed.json"


def import_species(db: Session) -> int:
    rows = json.loads(SEED_FILE.read_text(encoding="utf-8"))
    statement = insert(Species.__table__).on_conflict_do_nothing(
        index_elements=["scientific_name", "name_zh"]
    )
    result = db.execute(statement, rows)
    db.commit()
    return result.rowcount


if __name__ == "__main__":
    Species.metadata.create_all(engine)
    with Session(engine) as db:
        print(f"已导入 {import_species(db)} 种物种")
