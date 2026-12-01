"""Поля форм (multipart) — лише в UTF-8 (S-53).

Starlette, якщо байти поля не є UTF-8, мовчки читає їх як Latin-1: програма, що надіслала Windows-1251,
отримувала б успіх, а в базі лишалося б «Äåìî» замість «Демо». Тепер такий запит відхиляється:
400 INVALID_ENCODING.
"""

from starlette import formparsers


def _strict_decode(src: bytes | bytearray, codec: str) -> str:
    try:
        return src.decode(codec)
    except (UnicodeDecodeError, LookupError) as exc:
        raise formparsers.MultiPartException("INVALID_ENCODING") from exc


def install() -> None:
    # приватна функція бібліотеки: якщо її перейменують, тест test_s53 це покаже
    formparsers._user_safe_decode = _strict_decode  # noqa: SLF001
