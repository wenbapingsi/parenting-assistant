from fastapi import FastAPI

from app.api import router

app = FastAPI(title="Parenting Assistant MVP")
app.include_router(router)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
