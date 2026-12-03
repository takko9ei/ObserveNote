from pathlib import Path
from typing import Annotated

from fastapi import Depends, Request

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session

DATA_DIR = Path(__file__).resolve().parents[1] / "data"


class Base(DeclarativeBase):
    pass


def make_engine(url):
    engine = create_engine(url, connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys = ON")

    return engine


engine = make_engine(f"sqlite:///{DATA_DIR / 'observenote.db'}")


def get_db(request: Request):
    with Session(request.app.state.database_engine) as db:
        yield db


Database = Annotated[Session, Depends(get_db)]
