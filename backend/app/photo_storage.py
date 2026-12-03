from io import BytesIO
from pathlib import Path

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps

UPLOAD_DIR = Path(__file__).resolve().parents[1] / "uploads"
MAX_PHOTO_BYTES = 10 * 1024 * 1024
PHOTO_EXTENSIONS = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}


def prepare_photo(upload: UploadFile) -> tuple[str, bytes, bytes]:
    filename = upload.filename or "照片"
    content = upload.file.read(MAX_PHOTO_BYTES + 1)
    if len(content) > MAX_PHOTO_BYTES:
        raise HTTPException(400, f"{filename}：单张照片不能超过 10 MB")

    try:
        with Image.open(BytesIO(content), formats=list(PHOTO_EXTENSIONS)) as image:
            extension = PHOTO_EXTENSIONS[image.format]
            image = ImageOps.exif_transpose(image)
            image.thumbnail((400, 400))
            if image.mode not in {"RGB", "RGBA"}:
                image = image.convert("RGBA" if image.has_transparency_data else "RGB")
            with BytesIO() as thumbnail:
                image.save(thumbnail, format="WEBP")
                return extension, content, thumbnail.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        raise HTTPException(400, f"{filename}：照片格式无效或无法解码，仅支持 JPG、PNG、WebP") from error


def delete_photo_files(upload_dir: Path, file_path: str, thumb_path: str):
    (upload_dir / file_path).unlink(missing_ok=True)
    (upload_dir / thumb_path).unlink(missing_ok=True)
