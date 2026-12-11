import copy
import json
from datetime import date
from pathlib import Path
import sqlite3
import tempfile
import unittest

from snapshot_coverage import audit_page, merge_pages
import year_archive as archive


def table(rows):
    return {"columns": ["编号"], "rows": [[r] for r in rows]}


class SnapshotTests(unittest.TestCase):
    def test_links_new_child_tabs_without_replacing_main_or_verified_tab(self):
        path = "产品管理/产品列表"
        kept = {"tables": [table(["x","y"])], "complete": True, "total": 2,
                "details": {"x": {"tables": [{"title": "甲", **table([1,2]), "complete": True, "total": 2}]}}}
        delta = {"details": {"x": {"tables": [{"title":"甲", **table([1])}, {"title":"乙", **table([]),
                    "status":"empty_verified"}]}, "y": {"fields":[["字段","值"]]}}}
        merged = merge_pages(iter([kept,delta]),path)
        self.assertEqual(merged["tables"],kept["tables"])
        self.assertEqual(len(merged["details"]["x"]["tables"][0]["rows"]),2)
        self.assertEqual(len(merged["details"]),2)
        report = audit_page(path,{"kind":"list"},merged)
        self.assertEqual(set(report["按父键已核齐的分区数（逐区）"].split("；")),{"甲=1","乙=1"})

    def test_partial_filtered_queries_and_duplicate_pages_cannot_claim_full_list(self):
        p = dict(total=3,pageSize=2,queryKey="all",pageNumber=1,tables=[table(["x","y"])])
        filtered = dict(total=1,tables=[table(["x"])],complete=True,filters=[{"label":"编号","value":"x"}])
        self.assertEqual(merge_pages([p,filtered], "模块/页面")["total"],3)
        two = dict(p,pageNumber=2,tables=[table(["z"])])
        self.assertTrue(merge_pages([p,two],"模块/页面")["complete"])
        a = dict(p,total=4)
        b = dict(a,pageNumber=2)
        self.assertFalse(merge_pages([a,b],"模块/页面").get("complete",False))


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name)
        self.db = sqlite3.connect(":memory:")
        archive.initialize(self.db)
        self.identity = {"title":"mes - 测试数据", "query":"按操作日期", "pageSize":2,
                         "filters":[["操作时间",[["开始","2026-01-01"],["结束","2026-01-02"]],[]]],
                         "columns":["产品SN码","操作时间"]}
        self.manifest = {"format":"mes-arco-pages-v1", "identity":self.identity,
                         "firstTotal":3,"pagesSaved":1,"rowsSaved":2,"sourceComplete":False}
        self.rows = [["A","2026-01-01 08:00:00"],["B","2026-01-02 09:00:00"]]
        self.addpart(1,self.rows,2)

    def tearDown(self):
        self.db.close()
        self.tmp.cleanup()

    def addpart(self, number, rows, cumulative):
        data = {"number":number,"total":3,"rows":rows,"rowsDigest":archive.digest(rows),
                "cumulativeRows":cumulative,"identityDigest":archive.digest(self.identity)}
        (self.folder/f"page-{number:08d}.json").write_text(json.dumps(data),encoding="utf-8")

    def ingest(self):
        (self.folder/"manifest.json").write_text(json.dumps(self.manifest),encoding="utf-8")
        archive.import_manifest(self.db,self.folder,{})

    def test_resume_replay_filter_validation_and_daily_accounting(self):
        self.ingest()
        self.ingest()
        self.assertEqual(archive.list_runs(self.db)[0]["rowsSaved"],2)
        self.addpart(2,[["C","2025-01-02 15:30:00"]],3)
        self.manifest.update(pagesSaved=2,rowsSaved=3,sourceComplete=True)
        with self.assertRaisesRegex(ValueError,"操作时间"):
            self.ingest()
        self.assertEqual(archive.list_runs(self.db)[0]["rowsSaved"],2)
        self.addpart(2,[["C","2026-01-02T15:30:00"]],3)
        self.ingest()
        self.ingest()
        runs = archive.list_runs(self.db)
        self.assertEqual((runs[0]["rowsSaved"],runs[0]["complete"]),(3,1))
        self.assertEqual(archive.year_coverage(runs+runs,date(2026,1,3))[archive.TEST]["verifiedDays"],2)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM entries WHERE sn='C'").fetchone()[0],1)

    def test_unknown_sn_and_additional_test_filters(self):
        self.assertEqual(archive.classification(archive.SN,[{"label":"测试时间","value":"2026-01-02"}],{})[2],"生产年份未核")
        self.assertEqual(archive.classification(archive.SN,[{"label":"生产批次号","value":"B"}],{"B":"2026-01-02"}),
                         ("2026-01-02","2026-01-02","按已核生产批次","B"))
        filters = copy.deepcopy(self.identity["filters"])+[["工序",[["","限定"]],[]]]
        self.assertEqual(archive.classification(archive.TEST,filters,{})[2],"操作时间＋其他筛选")


if __name__ == "__main__":
    unittest.main()
