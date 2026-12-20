"""Controlled public messages for import reports, including legacy rows."""

MESSAGES = {
    "INVALID_JSON": "The row is not valid JSON.",
    "INVALID_STRUCTURE": "Expected an object with a messages array containing objects.",
    "INVALID_RECORD": "The row could not be imported.",
    "IMPORT_ERROR": "The row could not be imported.",
}


def internal_import_error(row, code):
    # Stored message text and unrecognized legacy codes are not trusted.
    safe_code = code if isinstance(code, str) and code in MESSAGES else "IMPORT_ERROR"
    return {"row": row, "code": safe_code, "message": MESSAGES[safe_code]}


def public_import_error(row, code):
    error = internal_import_error(row, code)
    error["code"] = "INVALID_RECORD"
    return error
