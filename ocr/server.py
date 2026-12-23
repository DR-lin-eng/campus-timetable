"""Internal-only ddddocr service. Captcha images and answers are never logged."""
import base64
import io
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault('OMP_NUM_THREADS', '1')
os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
os.environ.setdefault('MKL_NUM_THREADS', '1')

import ddddocr
from PIL import Image
from solver import normalize_answer

engine = ddddocr.DdddOcr(show_ad=False)
engine_lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def respond(self, status, payload):
        content = json.dumps(payload).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        self.respond(200 if self.path == '/health' else 404, {'ok': self.path == '/health'})

    def do_POST(self):
        if self.path != '/recognize':
            return self.respond(404, {'error': 'not found'})
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if size < 1 or size > 131072:
                return self.respond(413, {'error': 'image too large'})
            payload = json.loads(self.rfile.read(size))
            encoded = payload.get('image', '')
            if not isinstance(encoded, str) or not encoded.startswith(('data:image/png;base64,', 'data:image/jpeg;base64,', 'data:image/gif;base64,')):
                return self.respond(400, {'error': 'invalid image'})
            image_bytes = base64.b64decode(encoded.split(',', 1)[1], validate=True)
            with Image.open(io.BytesIO(image_bytes)) as image:
                if image.width > 800 or image.height > 400 or image.width < 1 or image.height < 1:
                    return self.respond(400, {'error': 'invalid dimensions'})
                image.verify()
            with engine_lock:
                raw = engine.classification(image_bytes)
            answer = normalize_answer(raw)
            if answer is None:
                return self.respond(422, {'error': 'captcha not recognized'})
            self.respond(200, {'code': answer})
        except Exception:
            self.respond(400, {'error': 'invalid captcha input'})


if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', int(os.environ.get('PORT', '8000'))), Handler).serve_forever()
