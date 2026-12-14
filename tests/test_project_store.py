"""Testes da migração opção 3 (projeto = pasta com project.json).

- Universo antigo (só JSON, caminhos absolutos) continua legível.
- Universo novo já nasce como pasta + project.json.
- Migração copia sem apagar o original, com backup do JSON.
- project.json corrompido/ausente cai de volta para o lore_universes.json.
- Exportação de migrado e de não-migrado dá o mesmo pacote (mesmos arquivos).
- Tutorial (create_sample_project) cria no novo formato.
- Exclusão: manter não apaga nada; deletar só apaga o listado/confirmado
  e nunca um arquivo externo fora da pasta sem confirmação.
Nenhum teste acessa a internet.
"""
import json
import os
import shutil
import tempfile
import unittest

from _env import clear_data
import lore_universe as lore
import project_export as px
import project_store as store


def _mkfile(path, text="conteúdo"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return path


class StoreTests(unittest.TestCase):
    def setUp(self):
        clear_data()

    def test_read_missing_or_corrupt_returns_none_never_raises(self):
        self.assertIsNone(store.read_project(os.path.join(store.projects_root(), "inexistente")))
        d = os.path.join(store.projects_root(), "x")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "project.json"), "w", encoding="utf-8") as f:
            f.write("{json quebrado")
        self.assertIsNone(store.read_project(d))
        with open(os.path.join(d, "project.json"), "w", encoding="utf-8") as f:
            json.dump({"format": "outro", "version": 99, "universe": {}}, f)
        self.assertIsNone(store.read_project(d))

    def test_write_read_roundtrip_relative_paths(self):
        u = {"id": "abc123", "name": "Solaris", "owner": "ana",
             "linked_paths": [], "works": [], "events": []}
        d = store.project_dir_for("Solaris", "abc123")
        store.write_project(d, u)
        data = store.read_project(d)
        self.assertEqual(data["format"], "biazzitech-project")
        self.assertEqual(data["version"], 1)
        self.assertEqual(data["universe"]["id"], "abc123")
        self.assertEqual(store.find_project_dir("abc123"), d)

    def test_copy_into_project_never_touches_original(self):
        with tempfile.TemporaryDirectory() as ext:
            doc = _mkfile(os.path.join(ext, "cap1.md"), "Kael não usa magia.")
            secret = _mkfile(os.path.join(ext, ".env"), "CHAVE=segredo")
            d = os.path.join(store.projects_root(), "p1")
            copied, missing, skipped = store.copy_into_project(d, [("universo", [ext])])
            self.assertEqual(len(copied), 1)
            self.assertEqual(copied[0]["source"], doc)
            self.assertTrue(os.path.isfile(copied[0]["dest"]))
            self.assertTrue(os.path.isfile(doc))  # original intacto
            self.assertTrue(any(s["path"] == secret for s in skipped))  # credencial não copiada
            self.assertFalse(os.path.isfile(os.path.join(d, "arquivos", "universo", os.path.basename(ext), ".env")))


class LegacyUniverseTests(unittest.TestCase):
    def setUp(self):
        clear_data()

    def test_legacy_universe_still_works_without_any_migration(self):
        with tempfile.TemporaryDirectory() as ext:
            doc = _mkfile(os.path.join(ext, "regras.md"), "Kael não pode usar magia de fogo.")
            u = lore.create_universe("Solaris", "legado", owner="ana")
            # simula o formato antigo: sem pasta de projeto
            data = lore._load()
            raw = lore._find_universe(data, u["id"])
            raw.pop("project_dir", None)
            raw.pop("migrated", None)
            lore._save(data)
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            got = [x for x in lore.list_universes(owner="ana", is_admin=False) if x["id"] == u["id"]][0]
            self.assertFalse(got.get("migrated"))
            self.assertIsNone(got.get("project_dir"))
            hits = lore.search_universe(u["id"], "Kael magia", owner="ana", is_admin=False)
            self.assertTrue(any(h.get("path") == doc for h in hits))
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            self.assertEqual(col["total_files"], 1)

    def test_new_universe_is_born_as_folder_project(self):
        u = lore.create_universe("Solaris Novo", owner="ana")
        self.assertTrue(u.get("project_dir"))
        self.assertTrue(os.path.isdir(u["project_dir"]))
        data = store.read_project(u["project_dir"])
        self.assertIsNotNone(data)
        self.assertEqual(data["format"], "biazzitech-project")
        self.assertEqual(data["version"], 1)
        self.assertEqual(data["universe"]["id"], u["id"])
        got = [x for x in lore.list_universes(owner="ana", is_admin=False) if x["id"] == u["id"]][0]
        self.assertTrue(got.get("migrated"))


class MigrationTests(unittest.TestCase):
    def setUp(self):
        clear_data()

    def _legacy_universe(self, ext):
        doc = _mkfile(os.path.join(ext, "cap1.md"), "Kael não usa magia.")
        u = lore.create_universe("Solaris", owner="ana")
        data = lore._load()
        raw = lore._find_universe(data, u["id"])
        raw.pop("project_dir", None)
        raw.pop("migrated", None)
        lore._save(data)
        lore.link_path(u["id"], ext, owner="ana", is_admin=False)
        return u, doc

    def test_migrate_copies_without_deleting_original_and_backs_up(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc = self._legacy_universe(ext)
            before = lore._load()
            res = lore.migrate_universe(u["id"], owner="ana", is_admin=False)
            self.assertTrue(res["backup"])  # backup do lore_universes.json
            self.assertTrue(os.path.isfile(res["backup"]))
            self.assertTrue(os.path.isfile(doc))  # original intacto, não movido
            self.assertEqual(len(res["copied"]), 1)
            copy_path = res["copied"][0]["dest"]
            self.assertTrue(os.path.isfile(copy_path))
            self.assertTrue(copy_path.startswith(res["project_dir"]))
            data = store.read_project(res["project_dir"])
            self.assertIsNotNone(data)
            self.assertEqual(data["universe"]["linked_paths_abs"], [ext])
            # caminhos no project.json são relativos à pasta
            self.assertTrue(all(not os.path.isabs(p) for p in data["universe"]["linked_paths"]))
            got = [x for x in lore.list_universes(owner="ana", is_admin=False) if x["id"] == u["id"]][0]
            self.assertTrue(got.get("migrated"))
            # busca continua funcionando (agora lê a cópia dentro da pasta)
            hits = lore.search_universe(u["id"], "Kael magia", owner="ana", is_admin=False)
            self.assertTrue(any(h.get("path") == copy_path for h in hits))

    def test_corrupt_project_json_falls_back_to_lore_json(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc = self._legacy_universe(ext)
            res = lore.migrate_universe(u["id"], owner="ana", is_admin=False)
            with open(os.path.join(res["project_dir"], "project.json"), "w", encoding="utf-8") as f:
                f.write("lixo { corrompido")
            got = [x for x in lore.list_universes(owner="ana", is_admin=False) if x["id"] == u["id"]][0]
            self.assertFalse(got.get("migrated"))  # sem erro, caiu para o JSON
            self.assertEqual(got.get("linked_paths"), [ext])  # absolutos legados
            hits = lore.search_universe(u["id"], "Kael magia", owner="ana", is_admin=False)
            self.assertTrue(any(h.get("path") == doc for h in hits))

    def test_missing_project_json_falls_back_to_lore_json(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc = self._legacy_universe(ext)
            res = lore.migrate_universe(u["id"], owner="ana", is_admin=False)
            os.remove(os.path.join(res["project_dir"], "project.json"))
            got = [x for x in lore.list_universes(owner="ana", is_admin=False) if x["id"] == u["id"]][0]
            self.assertFalse(got.get("migrated"))
            self.assertEqual(got.get("linked_paths"), [ext])

    def test_undo_migration_restores_legacy_paths_and_keeps_folder(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc = self._legacy_universe(ext)
            res = lore.migrate_universe(u["id"], owner="ana", is_admin=False)
            out = lore.undo_migration(u["id"], owner="ana", is_admin=False)
            self.assertEqual(out["restored_paths"], [ext])
            got = [x for x in lore.list_universes(owner="ana", is_admin=False) if x["id"] == u["id"]][0]
            self.assertFalse(got.get("migrated"))
            self.assertEqual(got.get("linked_paths"), [ext])
            self.assertTrue(os.path.isdir(res["project_dir"]))  # pasta fica no disco (órfã)
            self.assertTrue(os.path.isfile(doc))

    def test_export_migrated_equals_export_legacy_same_files(self):
        with tempfile.TemporaryDirectory() as ext:
            doc = _mkfile(os.path.join(ext, "cap1.md"), "Kael não usa magia.")
            u1 = lore.create_universe("A", owner="ana")
            data = lore._load()
            lore._find_universe(data, u1["id"]).pop("project_dir", None)
            lore._save(data)
            lore.link_path(u1["id"], ext, owner="ana", is_admin=False)
            u2 = lore.create_universe("B", owner="ana")
            lore._find_universe(lore._load(), u2["id"])  # já nasce pasta; vincula o mesmo ext
            lore.link_path(u2["id"], ext, owner="ana", is_admin=False)
            lore.migrate_universe(u2["id"], owner="ana", is_admin=False)
            c1 = px.collect_project(u1["id"], owner="ana", is_admin=False)
            c2 = px.collect_project(u2["id"], owner="ana", is_admin=False)
            f1 = sorted((i["rel"], i["sha256"]) for i in c1["items"])
            f2 = sorted((i["rel"], i["sha256"]) for i in c2["items"])
            # mesmo conteúdo (rel muda o escopo A/B -> compara só o hash)
            self.assertEqual([s for _, s in f1], [s for _, s in f2])
            p1, _ = px.build_package(c1, owner="ana")
            p2, _ = px.build_package(c2, owner="ana")
            import zipfile
            self.assertIn("project.json", zipfile.ZipFile(p2).namelist())  # migrado leva o manifesto
            self.assertNotIn("project.json", zipfile.ZipFile(p1).namelist())

    def test_migrate_same_folder_in_universe_and_work_copies_once(self):
        # Regressão do bug do Fausto: a mesma pasta vinculada no universo E
        # na obra era copiada duas vezes (arquivos/<escopo-1>/ e
        # arquivos/<escopo-2>/), criando os gêmeos siameses.
        with tempfile.TemporaryDirectory() as ext:
            doc = _mkfile(os.path.join(ext, "cap1.md"), "Kael não usa magia.")
            u = lore.create_universe("Solaris", owner="ana")
            data = lore._load()
            raw = lore._find_universe(data, u["id"])
            raw.pop("project_dir", None)
            raw.pop("migrated", None)
            lore._save(data)
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            w = lore.upsert_work(u["id"], "Livro 1", "principal", 1, owner="ana", is_admin=False)
            lore.link_path(u["id"], ext, work_id=w["id"], owner="ana", is_admin=False)
            res = lore.migrate_universe(u["id"], owner="ana", is_admin=False)
            self.assertEqual(len(res["copied"]), 1)
            got = [x for x in lore.list_universes(owner="ana", is_admin=False) if x["id"] == u["id"]][0]
            self.assertEqual(got["linked_paths"], got["works"][0]["linked_paths"])
            self.assertTrue(os.path.isfile(doc))  # original intacto


class SampleProjectTests(unittest.TestCase):
    def setUp(self):
        clear_data()

    def test_sample_project_is_born_in_new_format(self):
        res = lore.create_sample_project(owner="ana")
        u = res["universe"]
        self.assertTrue(u.get("project_dir"))
        self.assertTrue(os.path.isdir(u["project_dir"]))
        self.assertTrue(os.path.isfile(res["sample_docx"]))
        self.assertTrue(res["sample_docx"].startswith(u["project_dir"]))  # dentro da pasta
        data = store.read_project(u["project_dir"])
        self.assertIsNotNone(data)
        self.assertEqual(data["universe"]["id"], u["id"])
        # conteúdo do exemplo igual: docx + notas de lore dentro da pasta
        tree = lore.list_project_tree(u["id"], owner="ana", is_admin=False)
        self.assertGreaterEqual(tree["total_files"], 2)
        names = [f["name"] for s in tree["scopes"] for f in s["files"]]
        self.assertIn("Capitulo_01_A_Torre.docx", names)
        self.assertIn("Notas_de_Lore.md", names)
        # formato solto antigo não é mais criado
        self.assertFalse(os.path.isdir(os.path.join(os.path.dirname(u["project_dir"]), "exemplo_solaris")))


class DeleteTests(unittest.TestCase):
    def setUp(self):
        clear_data()

    def _migrated(self, ext):
        doc = _mkfile(os.path.join(ext, "cap1.md"), "Kael.")
        u = lore.create_universe("Solaris", owner="ana")
        lore.link_path(u["id"], ext, owner="ana", is_admin=False)
        res = lore.migrate_universe(u["id"], owner="ana", is_admin=False)
        return u, doc, res

    def test_plan_lists_files_with_location_and_inside_flag(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc, res = self._migrated(ext)
            plan = lore.plan_delete_universe(u["id"], owner="ana", is_admin=False)
            self.assertTrue(plan["migrated"])
            self.assertGreaterEqual(plan["total_files"], 1)
            # depois da migração o universo aponta para a CÓPIA dentro da
            # pasta; o original externo fica desvinculado e NÃO aparece no
            # plano (logo, nunca pode ser apagado por engano aqui)
            self.assertEqual([f for f in plan["files"] if f["path"] == doc], [])
            copy_path = res["copied"][0]["dest"]
            entry = [f for f in plan["files"] if f["path"] == copy_path]
            self.assertEqual(len(entry), 1)
            self.assertTrue(entry[0]["inside_project"])
            self.assertEqual(entry[0]["location"], os.path.dirname(copy_path))
            self.assertEqual(plan["external"], 0)
            self.assertTrue(all("location" in f and "path" in f for f in plan["files"]))

    def test_plan_lists_external_file_for_legacy_universe(self):
        with tempfile.TemporaryDirectory() as ext:
            doc = _mkfile(os.path.join(ext, "cap1.md"), "Kael.")
            u = lore.create_universe("Legado", owner="ana")
            data = lore._load()
            lore._find_universe(data, u["id"]).pop("project_dir", None)
            lore._save(data)
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            plan = lore.plan_delete_universe(u["id"], owner="ana", is_admin=False)
            self.assertFalse(plan["migrated"])
            entry = [f for f in plan["files"] if f["path"] == doc]
            self.assertEqual(len(entry), 1)
            self.assertFalse(entry[0]["inside_project"])  # externo, fora da pasta
            self.assertEqual(entry[0]["location"], ext)
            self.assertEqual(plan["external"], 1)

    def test_delete_keep_removes_only_entry_and_project_json(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc, res = self._migrated(ext)
            copy_path = res["copied"][0]["dest"]
            out = lore.delete_universe(u["id"], owner="ana", is_admin=False, mode="keep")
            self.assertEqual(out["deleted_files"], [])
            self.assertEqual(lore.list_universes(owner="ana", is_admin=False), [])
            self.assertFalse(os.path.isfile(os.path.join(res["project_dir"], "project.json")))
            self.assertTrue(os.path.isfile(copy_path))  # órfão no disco
            self.assertTrue(os.path.isfile(doc))  # original intacto

    def test_delete_mode_removes_folder_but_not_unconfirmed_external(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc, res = self._migrated(ext)
            out = lore.delete_universe(u["id"], owner="ana", is_admin=False,
                                       mode="delete", confirm_paths=[])
            self.assertFalse(os.path.isdir(res["project_dir"]))  # pasta do projeto some
            self.assertEqual(lore.list_universes(owner="ana", is_admin=False), [])
            self.assertTrue(os.path.isfile(doc))  # externo NÃO confirmado: fica

    def test_delete_mode_deletes_only_confirmed_external_file(self):
        # universo legado (arquivo externo vinculado): listado e confirmado
        # -> apaga; sem confirmação -> fica (ver teste seguinte).
        with tempfile.TemporaryDirectory() as ext:
            doc = _mkfile(os.path.join(ext, "cap1.md"), "Kael.")
            u = lore.create_universe("Legado", owner="ana")
            data = lore._load()
            lore._find_universe(data, u["id"]).pop("project_dir", None)
            lore._save(data)
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            out = lore.delete_universe(u["id"], owner="ana", is_admin=False,
                                       mode="delete", confirm_paths=[doc])
            self.assertFalse(os.path.isfile(doc))  # listado e confirmado: apaga
            self.assertEqual(out["deleted_files"], [doc])
            self.assertEqual(lore.list_universes(owner="ana", is_admin=False), [])

    def test_delete_unconfirmed_path_is_rejected(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc, res = self._migrated(ext)
            other = _mkfile(os.path.join(ext, "outro.md"), "x")
            with self.assertRaises(ValueError):
                lore.delete_universe(u["id"], owner="ana", is_admin=False,
                                     mode="delete", confirm_paths=[other])
            self.assertTrue(os.path.isfile(other))  # nada apagado

    def test_legacy_delete_keep_never_deletes_files(self):
        with tempfile.TemporaryDirectory() as ext:
            doc = _mkfile(os.path.join(ext, "cap1.md"), "Kael.")
            u = lore.create_universe("Legado", owner="ana")
            data = lore._load()
            lore._find_universe(data, u["id"]).pop("project_dir", None)
            lore._save(data)
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            lore.delete_universe(u["id"], owner="ana", is_admin=False)  # padrão = manter
            self.assertTrue(os.path.isfile(doc))
            self.assertEqual(lore.list_universes(owner="ana", is_admin=False), [])

    def test_open_location_rejects_path_outside_project(self):
        with tempfile.TemporaryDirectory() as ext:
            u, doc, res = self._migrated(ext)
            with self.assertRaises(ValueError):
                lore.open_file_location(u["id"], "/etc/passwd", owner="ana", is_admin=False)


if __name__ == "__main__":
    unittest.main()


class WiringTests(unittest.TestCase):
    """A rota do servidor e o JS da tela de Universos falam a mesma língua."""

    def test_server_routes_and_js_actions_match(self):
        import subprocess as sp
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        server = open(os.path.join(root, "studio_server.py"), encoding="utf-8").read()
        js = open(os.path.join(root, "ui", "lore_studio.js"), encoding="utf-8").read()
        for action in ("migrate", "undo_migration", "delete_plan", "open_location"):
            self.assertIn(f'"{action}"', server, f"rota {action} falta no servidor")
            self.assertIn(f"action: '{action}'", js, f"ação {action} falta no JS")
        self.assertIn("mode: 'delete'", js)
        self.assertIn("mode: 'keep'", js)
        self.assertIn("Abrir local", js)
        node_exe = shutil.which("node")
        if not node_exe:
            self.skipTest("Node.js não está instalado; validação sintática do JS indisponível.")
        node = sp.run([node_exe, "--check", os.path.join(root, "ui", "lore_studio.js")],
                      capture_output=True, text=True, encoding="utf-8", errors="replace")
        self.assertEqual(node.returncode, 0, node.stderr)
