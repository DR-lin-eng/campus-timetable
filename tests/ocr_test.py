import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'ocr'))
from solver import normalize_answer


class ArithmeticCaptchaTests(unittest.TestCase):
    def test_reference_arithmetic(self):
        for raw, result in [('3+5=?', '8'), ('8-2=', '6'), ('4x7?', '28'), ('6×3', '18'), ('8÷2', '4'), ('３＋５＝？', '8'), ('O+S=?', '5'), ('7', '7')]:
            with self.subTest(raw=raw):
                self.assertEqual(normalize_answer(raw), result)

    def test_ambiguous_or_executable_input_is_rejected(self):
        for raw in ['__import__("os")', '3/2', '1/0', '2-8', '1+2+3', '', None, 'a' * 50]:
            with self.subTest(raw=raw):
                self.assertIsNone(normalize_answer(raw))


if __name__ == '__main__':
    unittest.main()
