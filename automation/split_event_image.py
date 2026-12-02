import base64
import io
import json
import sys

from PIL import Image


def main():
    source = sys.stdin.buffer.read()
    if not source:
        raise ValueError("empty image")

    image = Image.open(io.BytesIO(source)).convert("RGB")
    # Gemini 무료 입력 토큰 분당 한도(250k) 아래로 유지하도록
    # 한 조각의 총 픽셀 수를 약 24만 이하로 제한한다.
    max_width = 600
    if image.width > max_width:
        ratio = max_width / image.width
        image = image.resize((max_width, max(1, round(image.height * ratio))), Image.Resampling.LANCZOS)

    # 표의 행이 경계에서 잘려도 다음 조각에서 다시 보이도록 약간 겹쳐 자른다.
    # 제품 카드에서는 상단 할인 표시와 하단 모델명이 같은 이미지에 남아야 한다.
    chunk_height = image.height if "--product-card" in sys.argv and image.height <= 900 else 400
    overlap = 60
    step = chunk_height - overlap
    chunks = []
    top = 0
    while top < image.height and len(chunks) < 16:
        bottom = min(image.height, top + chunk_height)
        part = image.crop((0, top, image.width, bottom))
        output = io.BytesIO()
        part.save(output, format="JPEG", quality=82, optimize=True, progressive=True)
        chunks.append({
            "mime_type": "image/jpeg",
            "data": base64.b64encode(output.getvalue()).decode("ascii"),
            "top": top,
            "bottom": bottom,
            "width": part.width,
            "height": part.height,
        })
        if bottom >= image.height:
            break
        top += step

    print(json.dumps({"sourceWidth": image.width, "sourceHeight": image.height, "chunks": chunks}))


if __name__ == "__main__":
    main()
