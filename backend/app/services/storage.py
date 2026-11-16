import boto3
from botocore.client import Config
from botocore.exceptions import ClientError

from app.config import settings

_client = None


def get_client():
    global _client

    if _client is None:
        _client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            aws_access_key_id=settings.s3_access_key,
            aws_secret_access_key=settings.s3_secret_key,
            config=Config(signature_version="s3v4"),
            region_name="us-east-1",
        )

    return _client


def ensure_bucket() -> None:
    client = get_client()

    try:
        client.head_bucket(Bucket=settings.s3_bucket)
    except ClientError:
        client.create_bucket(Bucket=settings.s3_bucket)


def upload(object_key: str, data: bytes, content_type: str) -> None:
    ensure_bucket()
    get_client().put_object(
        Bucket=settings.s3_bucket,
        Key=object_key,
        Body=data,
        ContentType=content_type,
    )


def download(object_key: str) -> bytes:
    response = get_client().get_object(Bucket=settings.s3_bucket, Key=object_key)
    return response["Body"].read()


def delete(object_key: str) -> None:
    get_client().delete_object(Bucket=settings.s3_bucket, Key=object_key)
