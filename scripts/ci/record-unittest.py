"""Run one registered Python suite and retain its real unittest outcomes."""
import json
import os
from pathlib import Path
import runpy
import sys
from types import SimpleNamespace
import unittest
from uuid import uuid4


if __name__ == "__main__":
    sys.argv = sys.argv[1:]
    script = Path(sys.argv[0]).resolve()
    target = script.relative_to(Path.cwd().resolve())
    sys.path[0] = str(script.parent)
    sys.dont_write_bytecode = True
    output = Path(os.environ["CI_EVIDENCE_DIR"])
    output.mkdir(parents=True, exist_ok=True)
    invocation = uuid4().hex
    versions = {}
    for name in os.environ.get("CI_PACKAGES", "").split():
        for directory in os.environ["PATH"].split(os.pathsep):
            if directory.endswith("/node_modules/.bin"):
                manifest = Path(directory).parent / name / "package.json"
                if manifest.is_file():
                    versions[name] = json.loads(manifest.read_text())["version"]
                    break

    def record(status, case=None):
        entry = dict(suite=os.environ["CI_SUITE"], file=str(target), status=status, packages=versions)
        if case is not None:
            entry["invocation"] = invocation
            entry["test"] = case.id().split(".")[-1]
            entry["parents"] = [type(case).__qualname__]
        with (output / "events.jsonl").open("a", encoding="utf8") as stream:
            print(json.dumps(entry), file=stream)

    class ObservedResult(unittest.TextTestResult):
        started = False
        successful = True

        def startTestRun(self):
            ObservedResult.started = True
            super().startTestRun()

        def stopTestRun(self):
            super().stopTestRun()
            ObservedResult.successful &= self.wasSuccessful()

        def failure_count(self):
            return len(self.failures) + len(self.errors) + len(self.unexpectedSuccesses)

        def startTest(self, test):
            super().startTest(test)
            self._initial_failures = self.failure_count()
            self._initial_skips = len(self.skipped) + len(self.expectedFailures)
            self._passed = False

        def addSuccess(self, test):
            super().addSuccess(test)
            self._passed = True

        def stopTest(self, test):
            # subTest callbacks carry synthetic names. Emit exactly one outcome
            # per parent method, including expected failures and partial skips.
            super().stopTest(test)
            if self.failure_count() > self._initial_failures:
                record("fail", test)
            elif not self._passed or len(self.skipped) + len(self.expectedFailures) > self._initial_skips:
                record("skip", test)
            else:
                record("pass", test)

    # Run the original main guard and CLI parser. A module without a guard
    # still gets the legacy unittest discovery pass, exactly once.
    unittest.TextTestRunner.resultclass = ObservedResult
    print(f"[ci] running {target}", file=sys.stderr)
    code = 1
    try:
        namespace = runpy.run_path(sys.argv[0], run_name="__main__")
        if not ObservedResult.started:
            unittest.main(module=SimpleNamespace(**namespace))
        code = 0
    except SystemExit as exit_request:
        code = 0 if exit_request.code is None else exit_request.code
    finally:
        if not ObservedResult.started or not ObservedResult.successful:
            code = 1
        record("pass" if code == 0 else "fail")
        print(f"[ci] {target} {'passed' if code == 0 else 'failed'}", file=sys.stderr)
    sys.exit(code)
