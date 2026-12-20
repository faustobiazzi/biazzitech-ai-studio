import os
import tempfile
import unittest

from _env import clear_data
import lore_universe as lore


class LoreUniverseTests(unittest.TestCase):
    def setUp(self):
        clear_data()

    def test_umbrella_chronology_and_linked_folder_without_copy(self):
        with tempfile.TemporaryDirectory() as external_dir:
            doc_path = os.path.join(external_dir, "regras_solaris.md")
            with open(doc_path, "w", encoding="utf-8") as f:
                f.write("# Poderes\nKael não pode usar magia de fogo após o pacto em Obra Inicial.\n")

            u = lore.create_universe("Solaris", "Universo sombrio compartilhado")
            w_post = lore.upsert_work(u["id"], "Posfacio Exemplo", role="posfacio", order=4)
            w_pre = lore.upsert_work(u["id"], "Obra Inicial", role="prefacio", order=1)
            w_main = lore.upsert_work(u["id"], "Obra Principal", role="principal", order=2)

            lore.link_path(u["id"], external_dir, work_id=w_pre["id"])
            lore.add_event(u["id"], "Pacto do Gelo", work_id=w_main["id"], tags=["Kael", "magia"], notes="Kael perde o fogo.")

            universes = lore.list_universes()
            self.assertEqual([w["title"] for w in universes[0]["works"]], ["Obra Inicial", "Obra Principal", "Posfacio Exemplo"])

            hits = lore.search_universe(u["id"], "Kael magia de fogo")
            self.assertTrue(len(hits) >= 2)
            self.assertTrue(any(h["kind"] == "file" and h["path"] == doc_path for h in hits))

            ctx = lore.build_lore_context(u["id"], work_id=w_post["id"], query="Kael magia")
            self.assertIn("Solaris", ctx)
            self.assertIn("Obra Inicial", ctx)
            self.assertIn("Posfacio Exemplo (posfacio) (OBRA ATUAL)", ctx)

    def test_owner_isolation_and_admin_visibility(self):
        u_ana = lore.create_universe("Obra Ana", owner="ana")
        u_bob = lore.create_universe("Obra Bob", owner="bob")
        self.assertEqual([u["id"] for u in lore.list_universes(owner="ana", is_admin=False)], [u_ana["id"]])
        self.assertEqual(len(lore.list_universes(owner="admin", is_admin=True)), 2)
        with self.assertRaises(PermissionError):
            lore.search_universe(u_bob["id"], "algo", owner="ana", is_admin=False)

    def test_priority_refs_from_studio_json_come_first(self):
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "normal.md"), "w", encoding="utf-8") as f:
                f.write("Kael aparece aqui normalmente.\n" * 5)
            with open(os.path.join(tmp, "cap1.studio.json"), "w", encoding="utf-8") as f:
                import json
                json.dump({"priority_refs": [{"tag": "Kael", "quote": "Regra absoluta", "note": "Kael nunca voa"}]}, f)

            u = lore.create_universe("Solaris")
            lore.link_path(u["id"], tmp)
            hits = lore.search_universe(u["id"], "Kael")
            self.assertEqual(hits[0]["kind"], "priority_ref")
            self.assertIn("Kael nunca voa", hits[0]["snippet"])

    def test_list_project_tree_lists_linked_files_without_copying(self):
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "cap1.docx"), "wb") as f:
                f.write(b"PK")
            with open(os.path.join(tmp, "mapa.png"), "wb") as f:
                f.write(b"\x89PNG")
            with open(os.path.join(tmp, "ignorar.exe"), "wb") as f:
                f.write(b"MZ")

            u = lore.create_universe("Projeto IDE", owner="ana")
            w = lore.upsert_work(u["id"], "Livro 1", "principal", 1, owner="ana")
            lore.link_path(u["id"], tmp, work_id=w["id"], owner="ana")

            tree = lore.list_project_tree(u["id"], owner="ana", is_admin=False)
            self.assertEqual(tree["universe"]["name"], "Projeto IDE")
            self.assertEqual(tree["total_files"], 2)
            work_scope = [s for s in tree["scopes"] if s["work_id"] == w["id"]][0]
            names = [f["name"] for f in work_scope["files"]]
            self.assertEqual(names, ["cap1.docx", "mapa.png"])

    def test_create_sample_project(self):
        res = lore.create_sample_project(owner="ana")
        u = res["universe"]
        self.assertEqual(u["name"], "Exemplo: Crônicas de Solaris")
        self.assertTrue(os.path.isfile(res["sample_docx"]))
        tree = lore.list_project_tree(u["id"], owner="ana", is_admin=False)
        self.assertGreaterEqual(tree["total_files"], 2)


if __name__ == "__main__":
    unittest.main()

class LoreDocxContextTests(unittest.TestCase):
    def setUp(self): clear_data()
    def test_docx_chunks_with_source_and_no_paste_instruction(self):
        import zipfile
        with tempfile.TemporaryDirectory() as d:
            path=os.path.join(d,"OBRA_PRINCIPAL_REVISADO_V3.docx")
            xml=('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
                 '<w:p><w:r><w:t>Carla Yandara viu Lucius e Erick lutando junto a uma lápide em São Miguel.</w:t></w:r></w:p>'
                 '<w:p><w:r><w:t>Texto sem relação sobre culinária.</w:t></w:r></w:p></w:body></w:document>')
            with zipfile.ZipFile(path,"w") as z: z.writestr("word/document.xml",xml)
            u=lore.create_universe("Universo Exemplo"); w=lore.upsert_work(u["id"],"Obra Principal",role="principal",order=1)
            lore.link_path(u["id"],d,work_id=w["id"])
            ctx=lore.build_lore_context(u["id"],query="ainda está misturado, consegue ler os dossiês e o doc Obra Principal v3? Carla Lucius")
            self.assertIn("Carla Yandara",ctx); self.assertIn("[fonte: OBRA_PRINCIPAL_REVISADO_V3.docx",ctx)
            self.assertIn("NUNCA peça ao usuário para colar",ctx)
            self.assertEqual(lore.pick_universe("fala de Obra Principal"),u["id"])
