"""Normalize the school's arithmetic captcha without evaluating arbitrary code."""
import re
import unicodedata


def normalize_answer(raw):
    if not isinstance(raw, str) or len(raw) > 40:
        return None
    text = unicodedata.normalize('NFKC', raw).strip()
    text = re.sub(r'[\s=?？]', '', text)
    text = text.translate(str.maketrans({'×': '*', 'x': '*', 'X': '*', '÷': '/', '−': '-', '一': '-', '十': '+'}))
    # Same numeric confusions as the supplied attendance project; operands only.
    text = text.translate(str.maketrans({'O': '0', 'o': '0', 'I': '1', 'l': '1', 'Z': '2', 'S': '5', 's': '5', 'B': '8', 'g': '9'}))
    if re.fullmatch(r'\d{1,4}', text):
        return str(int(text))
    match = re.fullmatch(r'(\d{1,2})([+\-*/])(\d{1,2})', text)
    if not match:
        return None
    left, operator, right = int(match[1]), match[2], int(match[3])
    if operator == '+':
        result = left + right
    elif operator == '-':
        result = left - right
    elif operator == '*':
        result = left * right
    else:
        if right == 0 or left % right:
            return None
        result = left // right
    return str(result) if 0 <= result <= 9999 else None
