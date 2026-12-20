"""Editar/reordenar universos e obras sem recriar nada (v1.13.1).

Cobre: migração de ordem antiga estável, inserir entre, subir/descer
com limites, arrastar (before/after), editar sem perder fatos/vínculos/
filhas, mover de pai e de universo, ciclo impossível, duplicar
estrutura sem fatos, isolamento por dono e ordem refletida em
árvore/galeria/seletores (list_universes é a fonte de todos).
"""
import json
import os
import unittest

from _env import clear_data
import lore_universe as lore


def names(owner="ana", admin=False):
    return [u["name"] for u in lore.list_universes(owner=owner, is_admin=admin)]


def titles(uid, owner="ana", admin=False):
    u = next(x for x in lore.list_universes(owner=owner, is_admin=admin)
             if x["id"] == uid)
    return [(w["title"], w["order"], w["depth"]) for w in u["works"]]


class UniverseOrderTests(unittest.TestCase):
    def setUp(self):
        clear_data()

    def mk(self, name, **kw):
        return lore.create_universe(name, owner="ana", as_folder=False, **kw)

    def test_insert_between_and_move_limits(self):
        a = self.mk("A"); b = self.mk("B"); c = self.mk("C")
        mid = self.mk("Entre", after_id=a["id"])
        self.assertEqual(names(), ["A", "Entre", "B", "C"])
        lore.move_universe(mid["id"], delta=-1, owner="ana", is_admin=False)
        self.assertEqual(names(), ["Entre", "A", "B", "C"])
        lore.move_universe(mid["id"], delta=-2, owner="ana", is_admin=False)
        self.assertEqual(names()[0], "Entre")  # limite: não sai da lista
        lore.move_universe(mid["id"], to="end", owner="ana", is_admin=False)
        self.assertEqual(names(), ["A", "B", "C", "Entre"])
        lore.move_universe(c["id"], before_id=a["id"], owner="ana", is_admin=False)
        self.assertEqual(names(), ["C", "A", "B", "Entre"])
        orders = [u["order"] for u in lore.list_universes(owner="ana", is_admin=False)]
        self.assertEqual(len(set(orders)), 4)

    def test_edit_universe_keeps_works_and_events(self):
        u = self.mk("Universo Exemplo")
        w = lore.upsert_work(u["id"], "Obra Principal", order=1, owner="ana", is_admin=False)
        lore.add_event(u["id"], "Fato", work_id=w["id"], owner="ana", is_admin=False)
        lore.update_universe(u["id"], name="Universo Exemplo Editado",
                             description="desc", owner="ana", is_admin=False)
        got = lore.list_universes(owner="ana", is_admin=False)[0]
        self.assertEqual(got["name"], "Universo Exemplo Editado")
        self.assertEqual(got["description"], "desc")
        self.assertEqual(len(got["works"]), 1)
        self.assertEqual(len(got["events"]), 1)

    def test_legacy_without_order_migrates_stably(self):
        legacy = {"universes": [
            {"id": "m", "name": "Universo Exemplo", "owner": "ana", "linked_paths": [],
             "works": [{"id": "w%d" % i, "title": "Obra %d" % i, "order": i + 1,
                        "role": "principal", "parent_id": None,
                        "linked_paths": []} for i in range(9)],
             "events": [{"id": "e%d" % i, "title": "Fato %d" % i}
                        for i in range(43)]},
            {"id": "z", "name": "Outro", "owner": "ana", "linked_paths": [],
             "works": [], "events": []},
        ]}
        with open(lore._store_path(), "w", encoding="utf-8") as f:
            json.dump(legacy, f)
        got = lore.list_universes(owner="ana", is_admin=False)
        self.assertEqual([u["name"] for u in got], ["Universo Exemplo", "Outro"])
        self.assertEqual(len(got[0]["works"]), 9)
        self.assertEqual(len(got[0]["events"]), 43)
        self.assertEqual([u["order"] for u in got], [1, 2])
        # persistido: segunda leitura não embaralha
        self.assertEqual(names(), ["Universo Exemplo", "Outro"])

    def test_owner_isolation_on_reorder(self):
        a = self.mk("Da Ana")
        bob = lore.create_universe("Do Bob", owner="bob", as_folder=False)
        with self.assertRaises(PermissionError):
            lore.move_universe(bob["id"], delta=-1, owner="ana", is_admin=False)
        with self.assertRaises(PermissionError):
            lore.update_universe(bob["id"], name="X", owner="ana", is_admin=False)
        self.assertEqual(names(), ["Da Ana"])

    def test_duplicate_universe_structure_without_events(self):
        u = self.mk("Universo Exemplo")
        h = lore.upsert_work(u["id"], "Obra Pai", order=1, owner="ana", is_admin=False)
        lore.upsert_work(u["id"], "Obra A", parent_id=h["id"], owner="ana", is_admin=False)
        lore.add_event(u["id"], "Fato", work_id=h["id"], owner="ana", is_admin=False)
        copy = lore.duplicate_universe(u["id"], owner="ana", is_admin=False)
        self.assertEqual(names(), ["Universo Exemplo", "Universo Exemplo (cópia)"])
        self.assertEqual([w["title"] for w in copy["works"]], ["Obra Pai", "Obra A"])
        self.assertEqual(copy["works"][1]["parent_id"], copy["works"][0]["id"])
        self.assertEqual(copy["events"], [])
        self.assertEqual(copy["linked_paths"], [])


class WorkOrderTests(unittest.TestCase):
    def setUp(self):
        clear_data()
        self.u = lore.create_universe("Universo Exemplo", owner="ana", as_folder=False)

    def work(self, title, **kw):
        kw.setdefault("owner", "ana"); kw.setdefault("is_admin", False)
        return lore.upsert_work(self.u["id"], title, **kw)

    def test_insert_between_renumbers_without_collision(self):
        self.work("Um", order=1)
        tres = self.work("Tres", order=2)
        self.work("Dois", order=None, before_id=tres["id"])
        self.assertEqual(titles(self.u["id"]),
                         [("Um", 1, 0), ("Dois", 2, 0), ("Tres", 3, 0)])

    def test_move_siblings_limits_and_block_with_children(self):
        pai = self.work("Pai", order=1)
        self.work("Filha", parent_id=pai["id"])
        self.work("Outra", order=3)
        lore.move_work(self.u["id"], pai["id"], to="end",
                       owner="ana", is_admin=False)
        self.assertEqual(titles(self.u["id"]),
                         [("Outra", 1, 0), ("Pai", 2, 0), ("Filha", 3, 1)])
        lore.move_work(self.u["id"], pai["id"], delta=2,
                       owner="ana", is_admin=False)
        self.assertEqual(titles(self.u["id"])[-1][0], "Filha")  # limite

    def test_edit_work_keeps_children_links_and_events(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            pai = self.work("Obra Pai", order=1)
            filha = self.work("Obra A", parent_id=pai["id"])
            lore.link_path(self.u["id"], tmp, work_id=filha["id"],
                           owner="ana", is_admin=False)
            lore.add_event(self.u["id"], "Fato", work_id=filha["id"],
                           owner="ana", is_admin=False)
            lore.upsert_work(self.u["id"], "Obra Pai Editado", role="principal",
                             order=1, summary="novo resumo", work_id=pai["id"],
                             parent_id=None, owner="ana", is_admin=False)
            got = lore.list_universes(owner="ana", is_admin=False)[0]
            self.assertEqual([w["title"] for w in got["works"]],
                             ["Obra Pai Editado", "Obra A"])
            self.assertEqual(got["works"][1]["linked_paths"], [tmp])
            self.assertEqual(len(got["events"]), 1)

    def test_move_parent_and_cycle_rejected(self):
        a = self.work("A", order=1)
        b = self.work("B", order=2)
        lore.move_work(self.u["id"], b["id"], parent_id=a["id"],
                       owner="ana", is_admin=False)
        self.assertEqual(titles(self.u["id"]), [("A", 1, 0), ("B", 2, 1)])
        with self.assertRaises(ValueError):
            lore.move_work(self.u["id"], a["id"], parent_id=b["id"],
                           owner="ana", is_admin=False)

    def test_move_work_to_other_universe_keeps_events(self):
        outro = lore.create_universe("Outro", owner="ana", as_folder=False)
        w = self.work("Viajante", order=1)
        self.work("Fica", order=2)
        lore.add_event(self.u["id"], "Fato viajante", work_id=w["id"],
                       owner="ana", is_admin=False)
        lore.move_work(self.u["id"], w["id"], dest_universe_id=outro["id"],
                       owner="ana", is_admin=False)
        self.assertEqual([t[0] for t in titles(self.u["id"])], ["Fica"])
        self.assertEqual([t[0] for t in titles(outro["id"])], ["Viajante"])
        dest = next(x for x in lore.list_universes(owner="ana", is_admin=False)
                    if x["id"] == outro["id"])
        self.assertEqual([e["title"] for e in dest["events"]],
                         ["Fato viajante"])

    def test_duplicate_work_structure_without_events(self):
        pai = self.work("Obra Pai", order=1)
        self.work("Obra A", parent_id=pai["id"])
        lore.add_event(self.u["id"], "Fato", work_id=pai["id"],
                       owner="ana", is_admin=False)
        copy = lore.duplicate_work(self.u["id"], pai["id"],
                                   owner="ana", is_admin=False)
        self.assertEqual([t[0] for t in titles(self.u["id"])],
                         ["Obra Pai", "Obra A", "Obra Pai (cópia)", "Obra A"])
        got = lore.list_universes(owner="ana", is_admin=False)[0]
        self.assertEqual(len(got["events"]), 1)
        self.assertEqual(copy["linked_paths"], [])

    def test_order_reflected_in_tree_and_gallery(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            for name in ("a.png", "b.png"):
                with open(os.path.join(tmp, name), "wb") as f:
                    f.write(b"\x89PNG")
            segunda = self.work("Segunda", order=1)
            primeira = self.work("Primeira", order=2)
            lore.link_path(self.u["id"], tmp, work_id=primeira["id"],
                           owner="ana", is_admin=False)
            lore.move_work(self.u["id"], primeira["id"], delta=-1,
                           owner="ana", is_admin=False)
            tree = lore.list_project_tree(self.u["id"], owner="ana",
                                          is_admin=False)
            work_scopes = [s["title"] for s in tree["scopes"] if s["work_id"]]
            self.assertEqual(work_scopes, ["Primeira", "Segunda"])
            gallery = lore.list_project_gallery_images(owner="ana",
                                                       is_admin=False)
            work_titles = [w["title"] for u in gallery["universes"]
                           for w in u["works"]]
            self.assertEqual(work_titles, ["Primeira", "Segunda"])


class UiWiringTests(unittest.TestCase):
    def test_context_menu_and_controls_present(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(root, "ui", "lore_studio.js"),
                  encoding="utf-8") as f:
            js = f.read()
        for needle in ("loreUniverseContextMenu", "universeMenuItems",
                       "workMenuItems", "Shift+F10", "makeDraggable",
                       "move_universe", "move_work", "update_universe",
                       "duplicate_universe", "duplicate_work",
                       "Nova obra filha", "role', 'menu'"):
            self.assertIn(needle, js)
        with open(os.path.join(root, "ui", "project_ide.js"),
                   encoding="utf-8") as f:
            ide = f.read()
        self.assertIn("loreUniverseContextMenu", ide)


if __name__ == "__main__":
    unittest.main()
