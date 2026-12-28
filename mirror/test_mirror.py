import unittest, json, tempfile
from pathlib import Path
from mneme import sync, checked


class Mirror(unittest.TestCase):
    def test_round_trip(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            record = dict(id='n',path='中文/test.md',text='original')
            batch = dict(cursor=1, live=['n'], items=[record])
            def fetch(**kwargs):
                return json.dumps(batch)
            sync(root, fetch, True)
            self.assertFalse((root/'Mneme').exists())
            sync(root, fetch)
            sync(root, fetch)
            base = root/'Mneme'
            (base/'中文/test.md').write_text('local')
            record.update(text='changed',path='new.md')
            sync(root,fetch)
            self.assertEqual((base/'new.md').read_text(),'changed')
            self.assertEqual(next((base/'Conflicts').rglob('test.md')).read_text(),'local')
            batch.update(cursor=2, live=[],items=[])
            sync(root,fetch)
            self.assertFalse((base/'new.md').exists())
            self.assertRaises(ValueError,checked,base,'../bad')
            (base/'link').symlink_to(root)
            self.assertRaises(ValueError,checked,base,'link/bad')
            with self.assertRaises(OSError):
                sync(root, lambda **kw: (_ for _ in ()).throw(OSError()))
            self.assertEqual(json.loads((base/'.mneme.json').read_text())['cursor'],2)
