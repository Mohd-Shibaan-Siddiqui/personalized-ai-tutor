"""LLM failures as API errors (api-documentation § 8.1)."""

from app.core.errors import AppError


def model_unavailable(detail: str) -> AppError:
    return AppError(
        503,
        "MODEL_UNAVAILABLE",
        "The AI model is not available right now.",
        details={"reason": detail},
    )


def model_output_invalid(errors: list[str]) -> AppError:
    # Rule: validate, retry once with the errors, otherwise fail VISIBLY (never guess).
    return AppError(
        502,
        "MODEL_OUTPUT_INVALID",
        "The AI model returned an answer in the wrong format twice.",
        details={"errors": errors[:5]},
    )
