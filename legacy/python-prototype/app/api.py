from fastapi import APIRouter
from app.schemas import AssistantRequest, AssistantResponse
from app.models_adapter import ModelAdapter
from app.context import assemble_context

router = APIRouter()

model = ModelAdapter()


@router.get("/health")
async def health():
    return {"status": "ok"}


@router.post("/assist", response_model=AssistantResponse)
async def assist(req: AssistantRequest):
    """Simple assist endpoint: assemble context and call model adapter."""
    context = assemble_context(req)
    resp = await model.generate(req.input_text, context=context)
    return AssistantResponse(answer=resp, source=model.provider)
