"""Read-only incremental Mneme mirror. Python 3.10+, standard library only."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.parse import urlencode, urlsplit
import uuid


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)


def checked(root, name):
    target = root
    for part in name.split('/'):
        if (part in ('', '.', '..') or part.endswith((' ', '.')) or
                any(c in part for c in '\\:*?"<>|\0') or
                part.split('.')[0].upper() in {'CON','PRN','NUL','AUX',*[f'{p}{n}' for p in ('COM','LPT') for n in range(10)]}):
            raise ValueError("Unsafe mirror path")
        target = target / part
        if target.is_symlink() or getattr(target, 'is_junction', lambda: False)() or not target.resolve().is_relative_to(root.resolve()):
            raise ValueError("Unsafe mirror link")
    return target


def sync(vault, fetch, dry=False):
    root = checked(vault.resolve(), 'Mneme')
    manifest = checked(root, '.mneme.json')
    state = json.loads(manifest.read_text('utf8')) if manifest.exists() else {'cursor': 0, 'items': {}}
    items = state['items']
    batch = json.loads(fetch(cursor=state['cursor']))
    live = set(batch['live'])
    if batch['cursor'] < state['cursor']:
        raise ValueError("Server cursor moved backwards. Check account.")
    updates = {x['id']: x for x in batch['items']}
    if any(key in live and key not in updates and (
            not checked(root, item['path']).exists() or
            digest(checked(root, item['path']).read_bytes()) != item['hash'])
            for key, item in items.items()):
        batch = json.loads(fetch(cursor=0))
        updates = {x['id']: x for x in batch['items']}
        live = set(batch['live'])
    # Finish all downloads before archiving or advancing the cursor.
    bodies = {k: fetch(file=x['file']) if 'file' in x else x['text'].encode()
              for k, x in updates.items()}
    owners = {x['path'].casefold(): k for k, x in items.items()}
    for key, x in updates.items():
        name = x['path']
        path = checked(root, name)
        if name.startswith('.') or name.split('/')[0].casefold() in ('archive','conflicts'):
            raise ValueError("Reserved path")
        if owners.get(name.casefold(),key) != key:
            raise ValueError("Two remote files have the same path")
        owners[name.casefold()] = key
    for key, old in list(items.items()):
        path = checked(root, old['path'])
        deleted = key not in live
        moved = key in updates and old['path'] != updates[key]['path']
        if path.exists():
            changed = digest(path.read_bytes()) != old['hash']
            if changed or moved or deleted:
                dest = checked(root, ('Conflicts/' if changed else 'Archive/') +
                               uuid.uuid4().hex + '/' + old['path'])
                print('Preserve', path, 'as', dest)
                if not dry:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    os.replace(path, dest)
        if deleted:
            del items[key]
    for key, x in updates.items():
        path = checked(root, x['path'])
        data = bodies[key]
        if path.exists() and digest(path.read_bytes()) != digest(data):
            dest = checked(root, 'Conflicts/' + uuid.uuid4().hex + '/' + x['path'])
            print('Preserve collision', path)
            if not dry:
                dest.parent.mkdir(parents=True, exist_ok=True)
                os.replace(path, dest)
        if not path.exists() or digest(path.read_bytes()) != digest(data):
            print('Write', path)
            if not dry:
                write(path, data)
        items[key] = {'path': x['path'], 'hash': digest(data)}
    if not dry:
        write(manifest, json.dumps({'items': items, 'cursor': batch['cursor']}).encode())


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("Unexpected redirect")


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', required=True)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    config = json.loads(Path(args.config).read_text('utf8'))
    url = config['origin'].rstrip('/')
    if urlsplit(url).scheme != 'https' and urlsplit(url).hostname not in ('localhost', '127.0.0.1'):
        raise ValueError('Expected HTTPS')

    def request(**params):
        req = Request(url + '/api/mirror?' + urlencode(params),
                      headers={'Authorization': 'Bearer ' + os.environ['MNEME_MIRROR_TOKEN']})
        with build_opener(NoRedirect).open(req, timeout=60) as response:
            data = response.read(25000001)
            if len(data) > 25000000:
                raise ValueError('Response too large')
            return data

    sync(Path(config['vault']).expanduser(), request, args.dry_run)
