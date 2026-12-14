from pathlib import Path
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

# Run against a released CLI. All Make requests go to this in-memory Meta fixture.
root = Path(__file__).resolve().parents[1]
binary = shutil.which(os.environ.get("SCHEMA_TEST_MAKECLI", "makecli"))
guide = (root / "skills/makecli/references/schema-change-verification.md").read_text()


def example(marker):
    match = re.search(r"<!-- " + marker + r" -->\s*```bash\n(.+?)\n```", guide, re.S)
    if not match:
        raise AssertionError("Missing executable guide example " + marker)
    return match.group(1)


def resource(kind, key, name):
    endpoint = {"entityKey": "invoice", "cardinality": "one"}
    if kind == "entity":
        props = {"fields": [{"key": "title", "type": "string", "name": "Title"}]}
    else:
        props = {"from": endpoint, "to": dict(endpoint, cardinality="many")}
    return {"type": "Make." + kind.title(), "key": key, "name": name, "appKey": "trial", "properties": props}


class DeliverySchema(unittest.TestCase):
    def setUp(self):
        self.assertIsNotNone(binary, "Install @qfeius/makecli or set SCHEMA_TEST_MAKECLI")
        tmp = tempfile.TemporaryDirectory(prefix="make schema ")
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.docs = self.folder / "reviewed batch"
        self.docs.mkdir()
        bindir = self.folder / "bin"
        bindir.mkdir()
        (bindir / "makecli").symlink_to(binary)
        self.cfg = self.folder / "config"
        self.cfg.mkdir()
        (self.cfg / "credentials").write_text("[fixture]\naccess_token = fixture-profile\n")
        (self.cfg / "config").write_text("[fixture]\nX-Tenant-ID = 117\nX-Operator-ID = 23\n")
        self.db = {"entity": {}, "relation": {}}
        self.writes = []
        self.requests = []
        self.role = "beta"
        self.app_status = 200
        self.overview_status = 200
        self.token = "fixture-profile"
        self.physical = "trial"
        self.target_readable = True
        case = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                obj = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or "{}")
                path = urlsplit(self.path).path.removeprefix("/api/make/")
                action = self.headers.get("X-Make-Target", "").split(".")[-1]
                key = obj.get("key")
                code = 200
                data = None
                status = 200
                case.requests.append((path, action))
                if (self.headers.get("Authorization") != "Bearer " + case.token or
                    self.headers.get("X-Tenant-ID") != "117" or self.headers.get("X-Operator-ID") != "23"):
                    status = 403
                elif path == "meta/v1/app" and action == "GetResource":
                    status = case.app_status
                    data = {"key": case.physical, "type": "Make.App", "meta": {"appID": "123", "appRole": case.role}}
                elif path == "deployment/v1/deployment/overview":
                    status = case.overview_status
                    data = {"tenantID": "117", "appKey": "trial"}
                elif path in ("meta/v1/entity", "meta/v1/relation") and obj.get("appKey") == "trial":
                    rows = case.db[path.rsplit("/", 1)[-1]]
                    if action == "ListResources":
                        data = list(rows.values())
                    elif action == "GetResource":
                        data = rows.get(key)
                        code = 200 if data else 404
                        if not case.target_readable:
                            status = 403
                    elif action in ("CreateResource", "UpdateResource"):
                        rows[key] = obj
                        case.writes.append(key)
                    else:
                        status = 404
                else:
                    status = 404
                payload = json.dumps({"code": code if status == 200 else status, "msg": "fixture", "data": data,
                                      "pagination": {"total": len(data) if isinstance(data, list) else 1}}).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.env = {"HOME": str(self.folder), "PATH": str(bindir) + os.pathsep + os.environ["PATH"],
                    "MAKE_CLI_CONFIG_DIR": str(self.cfg), "MAKE_CLI_UPDATE_NOTIFIER": "false",
                    "MAKE_META_SERVER_URL": "http://127.0.0.1:" + str(server.server_port),
                    "MAKECLI_SKILL_DIR": str(root / "skills/makecli"), "MAKE_SCHEMA_DIR": str(self.docs),
                    "MAKE_SCHEMA_CONTEXT": "test", "MAKE_SCHEMA_PROFILE": "fixture", "MAKE_SCHEMA_APP_KEY": "trial",
                    "HTTP_PROXY": "http://127.0.0.1:1", "HTTPS_PROXY": "http://127.0.0.1:1", "NO_PROXY": "127.0.0.1,localhost"}

    def put(self, filename, obj):
        dst = self.docs / filename
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(json.dumps(obj))

    def invoke(self, marker, extra=""):
        return subprocess.run(["bash", "-c", example(marker) + extra], cwd=self.folder, env=self.env,
                              text=True, capture_output=True, timeout=20)

    def test_reviewed_and_written_depth(self):
        names = ["root", "middle", "leaf"]
        for level, name in enumerate(names):
            self.put("sub/" * level + name + ".yaml", resource("entity", name, name))
        for depth, wanted in [(1, names[:1]), (None, names[:2]), (0, names)]:
            with self.subTest(depth=depth):
                self.db["entity"].clear()
                self.writes.clear()
                if depth is None:
                    self.env.pop("MAKE_SCHEMA_DEPTH", None)
                else:
                    self.env["MAKE_SCHEMA_DEPTH"] = str(depth)
                preview = self.invoke("schema-preview")
                self.assertEqual(preview.returncode, 1, preview.stderr)
                self.assertCountEqual([r["key"] for r in json.loads(preview.stdout)["entities"]], wanted)
                self.assertFalse(self.writes)
                applied = self.invoke("schema-apply")
                self.assertEqual(applied.returncode, 0, applied.stderr)
                self.assertCountEqual(self.writes, wanted)

    def test_symlink_input_matches_native_file_selection(self):
        self.put("invoice.yaml", resource("entity", "invoice", "Invoice"))
        directory_link = self.folder / "batch link"
        directory_link.symlink_to(self.docs, target_is_directory=True)
        self.env["MAKE_SCHEMA_DIR"] = str(directory_link)
        rejected = self.invoke("schema-preview")
        self.assertEqual(rejected.returncode, 2, rejected.stderr)
        self.assertEqual(rejected.stdout, "")
        self.assertNotEqual(self.invoke("schema-apply").returncode, 0)
        self.assertFalse(self.writes)
        # Both the native CLI and the preview accept a directory link with its trailing separator.
        self.env["MAKE_SCHEMA_DIR"] += os.sep
        self.assertEqual(self.invoke("schema-preview").returncode, 1)
        self.assertEqual(self.invoke("schema-apply").returncode, 0)
        file_link = self.folder / "single.yml"
        file_link.symlink_to(self.docs / "invoice.yaml")
        self.env["MAKE_SCHEMA_DIR"] = str(file_link)
        self.assertEqual(self.invoke("schema-preview").returncode, 0)
        self.assertEqual(self.invoke("schema-apply").returncode, 0)
        self.assertEqual(self.writes, ["invoice", "invoice"])

    def test_entity_and_relation_rename(self):
        for kind, key in [("entity", "invoice"), ("relation", "parent_link")]:
            self.db[kind][key] = resource(kind, key, "Old " + key)
            doc = resource(kind, key, "New invoice")
            if kind == "relation":
                del doc["name"]  # apply falls back to key.
            self.put(key + ".yaml", doc)
        preview = self.invoke("schema-preview")
        self.assertEqual(preview.returncode, 1, preview.stderr)
        result = json.loads(preview.stdout)
        self.assertEqual(result["summary"]["changed"], 2)
        for field, key, new in [("entities", "invoice", "New invoice"), ("relations", "parent_link", "parent_link")]:
            item, = result[field]
            self.assertEqual(item["status"], "changed")
            self.assertEqual(item["nameChange"],{"before":"Old " + key, "after":new})
        self.assertFalse(self.writes)
        self.assertEqual(self.invoke("schema-apply").returncode, 0)
        self.assertEqual(self.invoke("schema-preview").returncode, 0)

    def test_yaml_null_and_quoted_display_names(self):
        for kind, key, literal in [("entity", "invoice", "null"), ("relation", "parent_link", "~")]:
            old = resource(kind, key, literal)
            self.db[kind][key] = old
            # Native manifests may use YAML null or a quoted string with the same spelling.
            doc = self.docs / (key + ".yaml")
            base = "type: " + old["type"] + "\nkey: " + key + "\nappKey: trial\nproperties: " + json.dumps(old["properties"])
            doc.write_text(base + "\nname: " + json.dumps(literal) + "\n")
            self.assertEqual(self.invoke("schema-preview").returncode, 0)
            for token in [literal, "NULL", "Null", ""]:
                with self.subTest(kind=kind, token=token):
                    doc.write_text(base + "\nname: " + token + "\n")
                    preview = self.invoke("schema-preview")
                    self.assertEqual(preview.returncode, 1, preview.stderr)
                    group = "entities" if kind == "entity" else "relations"
                    self.assertEqual(json.loads(preview.stdout)[group][0]["nameChange"], {"before": literal, "after": key})
            self.assertEqual(self.invoke("schema-apply").returncode, 0)
            self.assertEqual(self.db[kind][key]["name"], key)
            doc.unlink()
            self.db[kind].clear()

    def test_model_during_overview_outage(self):
        self.overview_status = 503
        self.put("table.yaml", resource("entity", "invoice", "Invoice"))
        for source in ("profile", "env", "flag"):
            with self.subTest(source=source):
                self.token = "fixture-" + source
                if source != "profile":
                    self.env["MAKE_ACCESS_TOKEN"] = "fixture-env"
                extra = ' --access-token fixture-flag' if source == "flag" else ""
                preview = self.invoke("schema-preview", extra)
                self.assertEqual(preview.returncode, 1, preview.stderr)
                self.assertEqual(json.loads(preview.stdout)["entities"][0]["key"], "invoice")
                self.assertNotIn(self.token, preview.stderr + preview.stdout)
        self.assertIn("deployment/v1/deployment/overview", [path for path, _ in self.requests])
        self.assertNotIn(("meta/v1/app", "ListResources"), self.requests)
        self.assertFalse(self.writes)
        applied = self.invoke("schema-apply", " --access-token fixture-flag")
        self.assertEqual(applied.returncode, 0, applied.stderr)
        self.assertEqual(self.writes, ["invoice"])
        self.assertEqual(self.db["entity"]["invoice"]["name"], "Invoice")
        self.assertEqual(self.invoke("schema-preview", " --access-token fixture-flag").returncode, 0)

    def test_rename_preserves_field_diff_and_requires_readable_original(self):
        old = resource("entity", "invoice", "Original")
        self.db["entity"]["invoice"] = old
        doc = resource("entity", "invoice", "Updated")
        doc["properties"]["fields"][0]["type"] = "number"
        self.put("table.yaml", doc)
        result = self.invoke("schema-preview")
        self.assertEqual(result.returncode, 1, result.stderr)
        diff = json.loads(result.stdout)
        self.assertEqual(diff["summary"]["changed"], 1)
        self.assertEqual(diff["entities"][0]["fields"][0]["key"], "title")
        self.assertEqual(diff["entities"][0]["nameChange"], {"before": "Original", "after": "Updated"})
        self.target_readable = False
        refused = self.invoke("schema-preview")
        self.assertEqual(refused.returncode, 2)
        self.assertEqual(refused.stdout, "")
        self.assertFalse(self.writes)

    def test_meta_rejection_during_outage(self):
        self.overview_status = 503
        self.put("table.yaml", resource("entity", "invoice", "Invoice"))
        for role, key, status in [("prod", "trial", 200), (None, "trial", 200), ("beta", "other", 200), ("beta", "trial", 403)]:
            self.role, self.physical, self.app_status = role, key, status
            with self.subTest(role=role, key=key, status=status):
                rejected = self.invoke("schema-preview")
                self.assertEqual(rejected.returncode, 2)
                self.assertFalse(rejected.stdout)
                self.assertFalse(self.writes)

if __name__ == "__main__":
    unittest.main()
