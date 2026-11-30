#!/usr/bin/env python3
"""Pull the catalogue JSON back from the ArvanCloud bucket (the app's read host).

    pip install boto3
    ARVAN_KEY=... ARVAN_SECRET=... python3 tools/download-arvan.py [outdir]

The ten core files land in `outdir` (default ./arvan-pull). The bucket has no cover art.
"""
import os
from botocore.config import Config
import boto3

BUCKET = os.environ.get('ARVAN_BUCKET', 'xcat5')
OUT = os.environ.get('ARVAN_OUT', './arvan-pull')
s3 = boto3.client(
    's3',
    endpoint_url=os.environ.get('ARVAN_ENDPOINT', 'https://s3.ir-central1.arvanstorage.ir'),
    region_name=os.environ.get('ARVAN_REGION', 'ir-central1'),
    aws_access_key_id=os.environ['ARVAN_KEY'],
    aws_secret_access_key=os.environ['ARVAN_SECRET'],
    config=Config(signature_version='s3v4', s3={'addressing_style': 'path'}),
)

keys = ['games.json', 'features.json', 'config.json', 'notices.json', 'edits.json',
        'data/catalog-version.json'] + [f'data/catalog/part-{n}.json' for n in range(4)]
for key in keys:
    path = os.path.join(OUT, key)
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    s3.download_file(BUCKET, key, path)
    print('got', key, os.path.getsize(path))
