from huggingface_hub import hf_hub_download

REPO_ID = "ksturtzkopf/looking-for-trouble"
REVISION = "db7599dc998355786b18451a3286391252554a5d"
FILES = (
    "judgments.csv",
    "annotations/inventory.csv",
    "annotations/inventory.manifest.json",
)


def main() -> None:
    for filename in FILES:
        hf_hub_download(
            repo_id=REPO_ID,
            repo_type="dataset",
            revision=REVISION,
            filename=filename,
            local_dir="data",
            token=False,
        )
