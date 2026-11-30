#!/usr/bin/env python3
"""Upload the catalogue to the ArvanCloud S3 bucket that the app reads.

Needs boto3 and the bucket's key in the environment (never in this file):

    pip install boto3
    ARVAN_KEY=... ARVAN_SECRET=... python3 tools/upload-arvan.py

Every object is written public-read: a private upload makes the app's anonymous GET a 403.
"""
import glob
import os
import sys
from concurrent.futures import ThreadPoolExecutor

import boto3
from botocore.config import Config

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUCKET = os.environ.get('ARVAN_BUCKET', 'xcat5')
ENDPOINT = os.environ.get('ARVAN_ENDPOINT', 'https://s3.ir-central1.arvanstorage.ir')
REGION = os.environ.get('ARVAN_REGION', 'ir-central1')
KEY = os.environ.get('ARVAN_KEY')
SECRET = os.environ.get('ARVAN_SECRET')

if not KEY or not SECRET:
    sys.exit('set ARVAN_KEY and ARVAN_SECRET')

s3 = boto3.client('s3', endpoint_url=ENDPOINT, region_name=REGION,
                  aws_access_key_id=KEY, aws_secret_access_key=SECRET,
                  config=Config(signature_version='s3v4', s3={'addressing_style': 'path'},
                                retries={'max_attempts': 3}))

files = ['games.json', 'features.json', 'config.json', 'notices.json', 'edits.json',
         'data/catalog-version.json'] + [f'data/catalog/part-{n}.json' for n in range(4)]
files += sorted(glob.glob(os.path.join(ROOT, 'data/pages/*.json')))
files += sorted(glob.glob(os.path.join(ROOT, 'data/releases/*.json')))
print(len(files), 'files')

done = [0]
errors = []


def put(relative):
    try:
        with open(os.path.join(ROOT, relative), 'rb') as body:
            s3.put_object(Bucket=BUCKET, Key=relative, Body=body.read(),
                          ContentType='application/json', ACL='public-read')
        done[0] += 1
        if done[0] % 200 == 0:
            print(done[0], 'uploaded', flush=True)
    except Exception as error:  # keep going: one bad file must not stop the rest
        errors.append((relative, str(error)[:160]))


with ThreadPoolExecutor(max_workers=16) as pool:
    list(pool.map(put, files))

print('uploaded', done[0], 'errors', len(errors))
for item in errors[:10]:
    print('ERR', item)
print(s3.get_object(Bucket=BUCKET, Key='data/catalog-version.json')['Body'].read().decode())
