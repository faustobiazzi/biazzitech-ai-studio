"""Testes de importar/exportar projetos.

Coleta com cópia forçada, manifesto versionado, validação do pacote
(zip-slip, versão, hash), conflito (tamanho/datas, sobrescrever/pular/
renomear) e registro de destino. Nenhum teste acessa a internet.
"""
import hashlib
import json
import os
import tempfile
import unittest
import zipfile

from _env import clear_data
import conversations as convs
import lore_universe as lore
import project_export as px


class CollectTests(unittest.TestCase):
    def setUp(self):
        clear_data()

    def test_collect_copies_external_file_forced(self):
        with tempfile.TemporaryDirectory() as ext:
            doc = os.path.join(ext, "cap1.md")
            with open(doc, "w", encoding="utf-8") as f:
                f.write("# Capítulo 1\nKael não usa magia.\n")
            u = lore.create_universe("Solaris", "teste", owner="ana")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            self.assertEqual(col["total_files"], 1)
            it = col["items"][0]
            self.assertEqual(it["source"], doc)
            self.assertEqual(it["sha256"], hashlib.sha256(open(doc, "rb").read()).hexdigest())
            self.assertIn("Kael", it["preview"])
            # rel canônico: relativo à pasta vinculada, SEM prefixo de escopo.
            # O prefixo antigo ("Solaris/cap1.md") quebrava o round-trip:
            # depois da importação a pasta vinculada é o destino, e na
            # re-exportação o arquivo virava "Solaris/Solaris/cap1.md".
            self.assertEqual(it["rel"], "cap1.md")
            self.assertEqual(it["scope"], "Solaris")
            # o arquivo continua fora da pasta de dados: a cópia só acontece no pacote
            self.assertNotIn("biazzitech-tests", it["source"])

    def test_missing_file_is_recorded_not_fatal(self):
        with tempfile.TemporaryDirectory() as ext:
            doc = os.path.join(ext, "some.md")
            with open(doc, "w", encoding="utf-8") as f:
                f.write("x")
            u = lore.create_universe("Some", owner="ana")
            lore.link_path(u["id"], doc, owner="ana", is_admin=False)
            os.remove(doc)
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            self.assertEqual(col["total_files"], 0)
            self.assertEqual(len(col["missing"]), 1)
            self.assertIn("não encontrado", col["missing"][0]["reason"])

    def test_same_basename_in_two_folders_keeps_both(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            for d, txt in ((a, "AAA"), (b, "BBB")):
                with open(os.path.join(d, "notas.md"), "w", encoding="utf-8") as f:
                    f.write(txt)
            u = lore.create_universe("Dup", owner="ana")
            lore.link_path(u["id"], a, owner="ana", is_admin=False)
            lore.link_path(u["id"], b, owner="ana", is_admin=False)
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            rels = [it["rel"] for it in col["items"]]
            self.assertEqual(len(rels), 2)
            self.assertEqual(len(set(rels)), 2)
            self.assertTrue(any("(1)" in r for r in rels))

    def test_credentials_never_collected(self):
        with tempfile.TemporaryDirectory() as ext:
            for name in (".env", "users.json", "chave.key"):
                with open(os.path.join(ext, name), "w", encoding="utf-8") as f:
                    f.write("SEGREDO")
            with open(os.path.join(ext, "ok.md"), "w", encoding="utf-8") as f:
                f.write("ok")
            u = lore.create_universe("Seguro", owner="ana")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            self.assertEqual([it["name"] for it in col["items"]], ["ok.md"])
            self.assertEqual(len(col["skipped"]), 3)

    def test_conversation_linked_by_universe_is_collected(self):
        u = lore.create_universe("Solaris", owner="ana")
        c = convs.create("ana", title="Sobre Kael")
        px.link_conversation(c["id"], u["id"], "", ("ana",))
        col = px.collect_project(u["id"], owner="ana", is_admin=False)
        self.assertEqual([x["id"] for x in col["conversations"]], [c["id"]])
        self.assertTrue(px.link_conversation(c["id"], u["id"], "", ("ana",)))

    def test_admin_sees_whole_project(self):
        u = lore.create_universe("De Ana", owner="ana")
        col = px.collect_project(u["id"], owner="admin", is_admin=True)
        self.assertEqual(col["universe"]["name"], "De Ana")
        with self.assertRaises(ValueError):
            px.collect_project(u["id"], owner="bob", is_admin=False)


class PackageTests(unittest.TestCase):
    def setUp(self):
        clear_data()
        self.tmp = tempfile.mkdtemp()

    def _make_collection(self, name="Solaris"):
        ext = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(ext, ignore_errors=True))
        doc = os.path.join(ext, "cap1.md")
        with open(doc, "wb") as f:
            f.write(b"Kael\n")
        u = lore.create_universe(name, owner="ana")
        lore.link_path(u["id"], ext, owner="ana", is_admin=False)
        col = px.collect_project(u["id"], owner="ana", is_admin=False)
        self.ext = ext
        self.doc = doc
        return col, u

    def _make_package(self, name="Solaris"):
        col, u = self._make_collection(name)
        out, mf = px.build_package(col, owner="ana", out_path=os.path.join(self.tmp, "p.btproj.zip"))
        return out, mf, col, u

    def test_roundtrip_manifest_and_hash(self):
        out, mf, col, u = self._make_package()
        self.assertEqual(mf["format"], "biazzitech-project")
        self.assertEqual(mf["version"], 1)
        mf2, _ = px.validate_package(out)
        self.assertEqual(mf2["universe"]["name"], "Solaris")
        self.assertEqual(mf2["files"][0]["sha256"], mf["files"][0]["sha256"])
        with zipfile.ZipFile(out) as z:
            self.assertIn("manifest.json", z.namelist())
            self.assertIn("universe.json", z.namelist())
            self.assertEqual(z.read("files/" + mf["files"][0]["rel"]).decode(), "Kael\n")

    def test_zip_slip_member_rejected(self):
        out, mf, col, u = self._make_package()
        bad = os.path.join(self.tmp, "bad.btproj.zip")
        with zipfile.ZipFile(out) as src, zipfile.ZipFile(bad, "w") as dst:
            for n in src.namelist():
                dst.writestr(n, src.read(n))
            dst.writestr("../../fora.txt", b"malicioso")
        with self.assertRaises(px.ProjectError):
            px.validate_package(bad)

    def test_wrong_version_rejected(self):
        out, mf, col, u = self._make_package()
        bad = os.path.join(self.tmp, "v2.btproj.zip")
        with zipfile.ZipFile(out) as src:
            names = {n: src.read(n) for n in src.namelist()}
        names["manifest.json"] = json.dumps({**json.loads(names["manifest.json"]), "version": 99}).encode()
        with zipfile.ZipFile(bad, "w") as dst:
            for n, data in names.items():
                dst.writestr(n, data)
        with self.assertRaises(px.ProjectError):
            px.validate_package(bad)

    def test_tampered_file_hash_rejected(self):
        out, mf, col, u = self._make_package()
        bad = os.path.join(self.tmp, "t.btproj.zip")
        with zipfile.ZipFile(out) as src:
            names = {n: src.read(n) for n in src.namelist()}
        rel = mf["files"][0]["rel"]
        names[f"files/{rel}"] = b"conteudo alterado"
        with zipfile.ZipFile(bad, "w") as dst:
            for n, data in names.items():
                dst.writestr(n, data)
        with self.assertRaises(px.ProjectError):
            px.validate_package(bad)


class ImportTests(unittest.TestCase):
    def setUp(self):
        clear_data()
        self.tmp = tempfile.mkdtemp()

    def _export(self, name="Solaris"):
        with tempfile.TemporaryDirectory() as ext:
            doc = os.path.join(ext, "cap1.md")
            with open(doc, "w", encoding="utf-8") as f:
                f.write("Kael\n")
            u = lore.create_universe(name, "desc", owner="ana")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            out, mf = px.build_package(col, owner="ana", out_path=os.path.join(self.tmp, "p.btproj.zip"))
            return out, mf

    def test_import_creates_universe_and_record(self):
        out, mf = self._export()
        dest = os.path.join(self.tmp, "destino")
        res = px.apply_import(out, dest, owner="bob", is_admin=False)
        self.assertTrue(os.path.isfile(os.path.join(dest, "cap1.md")))
        self.assertTrue(os.path.isfile(os.path.join(dest, "project_import.json")))
        with open(os.path.join(dest, "project_import.json"), encoding="utf-8") as f:
            rec = json.load(f)
        self.assertEqual(rec["dest_root"], dest)
        self.assertEqual(rec["universe_name"], "Solaris")
        self.assertEqual(res["files_written"], 1)
        # o universo importado existe e aponta para o destino
        found = [u for u in lore.list_universes(owner="bob", is_admin=False) if u["name"] == "Solaris"]
        self.assertEqual(len(found), 1)
        self.assertIn(dest, found[0]["linked_paths"])

    def test_conflict_plan_shows_both_sides(self):
        out, mf = self._export()
        dest = os.path.join(self.tmp, "destino")
        existing = os.path.join(dest, "cap1.md")
        os.makedirs(dest, exist_ok=True)
        with open(existing, "w", encoding="utf-8") as f:
            f.write("conteudo antigo bem maior que o novo\n")
        plan = px.plan_import(mf, dest, owner="bob", is_admin=False)
        self.assertFalse(plan["universe_exists"])  # ainda não importado
        entry = plan["files"][0]
        self.assertEqual(entry["status"], "conflict")
        self.assertGreater(entry["existing"]["size"], entry["incoming"]["size"])
        self.assertIn("modified", entry["existing"])
        self.assertIn("created", entry["existing"])
        self.assertIn("created", entry["incoming"])
        self.assertEqual(entry["suggested_rename"], "cap1 (1).md")

    def test_conflict_overwrite_skip_rename(self):
        out, mf = self._export()
        dest = os.path.join(self.tmp, "destino")
        existing = os.path.join(dest, "cap1.md")
        os.makedirs(dest, exist_ok=True)
        with open(existing, "w", encoding="utf-8") as f:
            f.write("antigo\n")
        rel = mf["files"][0]["rel"]
        # pular: mantém o antigo
        px.apply_import(out, dest, decisions={rel: "skip"}, owner="bob", is_admin=False)
        self.assertEqual(open(existing, encoding="utf-8").read(), "antigo\n")
        # renomear: cria cap1 (1).md e mantém o antigo
        res = px.apply_import(out, dest, decisions={rel: "rename"}, owner="bob", is_admin=False)
        self.assertEqual(res["renamed"], 1)
        self.assertTrue(os.path.isfile(os.path.join(dest, "cap1 (1).md")))
        self.assertEqual(open(existing, encoding="utf-8").read(), "antigo\n")
        # sobrescrever: troca o conteúdo
        px.apply_import(out, dest, decisions={rel: "overwrite"}, owner="bob", is_admin=False)
        self.assertEqual(open(existing, encoding="utf-8").read(), "Kael\n")

    def test_same_name_project_is_an_update(self):
        out, mf = self._export()
        dest = os.path.join(self.tmp, "destino")
        px.apply_import(out, dest, owner="bob", is_admin=False)
        # segunda importação do mesmo pacote: universo já existe -> reusa (update)
        plan = px.plan_import(mf, dest, owner="bob", is_admin=False)
        self.assertTrue(plan["universe_exists"])
        self.assertEqual(plan["files"][0]["status"], "identical")
        res = px.apply_import(out, dest, owner="bob", is_admin=False)
        self.assertEqual(len(lore.list_universes(owner="bob", is_admin=False)), 1)

    def test_conversation_imported_with_universe_link(self):
        u = lore.create_universe("Solaris", owner="ana")
        c = convs.create("ana", title="Sobre Kael")
        px.link_conversation(c["id"], u["id"], "", ("ana",))
        with tempfile.TemporaryDirectory() as ext:
            with open(os.path.join(ext, "a.md"), "w", encoding="utf-8") as f:
                f.write("a")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            out, mf = px.build_package(col, owner="ana", out_path=os.path.join(self.tmp, "p.btproj.zip"))
        dest = os.path.join(self.tmp, "destino")
        res = px.apply_import(out, dest, owner="bob", is_admin=False)
        self.assertEqual(res["conversations"], 1)
        new_id = res["conversation_map"][0]["new_id"]
        imported = convs._load(new_id)
        self.assertEqual(imported["universe_id"], res["universe_id"])
        self.assertEqual(imported["owner"], "bob")


class LimitsTests(unittest.TestCase):
    """Regra do Fausto: em rede, o limite é informado na tela e, se o pacote
    passar dele, a orientação é contatar o administrador — sem mudar o teto."""

    def setUp(self):
        clear_data()
        self.tmp = tempfile.mkdtemp()

    def _repo_root(self):
        return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def test_package_too_large_member_rejected_with_admin_guidance(self):
        # Arquivo esparso de 257 MB (só zeros, comprime para quase nada no zip):
        # o validador recusa pelo tamanho declarado, antes de ler o conteúdo.
        big = os.path.join(self.tmp, "grande.bin")
        with open(big, "wb") as f:
            f.truncate(257 * 1024 * 1024)
        # Monta um pacote mínimo aqui mesmo.
        ext = tempfile.mkdtemp()
        doc = os.path.join(ext, "a.md")
        with open(doc, "w", encoding="utf-8") as f:
            f.write("a")
        uu = lore.create_universe("Grande", owner="ana")
        lore.link_path(uu["id"], ext, owner="ana", is_admin=False)
        col2 = px.collect_project(uu["id"], owner="ana", is_admin=False)
        pkg, mf2 = px.build_package(col2, owner="ana", out_path=os.path.join(self.tmp, "g.btproj.zip"))
        with zipfile.ZipFile(pkg, "a", zipfile.ZIP_DEFLATED) as z:
            z.write(big, arcname="files/Grande/grande.bin")
        with self.assertRaises(px.ProjectError) as ctx:
            px.validate_package(pkg)
        self.assertIn("contate o administrador", str(ctx.exception).lower())

    def test_ui_import_shows_limit_and_admin_guidance(self):
        root = self._repo_root()
        with open(os.path.join(root, "ui", "project_transfer.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn("60 MB", js)
        self.assertIn("512 MB", js)
        self.assertIn("administrador", js.lower())
        with open(os.path.join(root, "studio_ui.html"), encoding="utf-8") as f:
            html = f.read()
        self.assertIn("pt-import-limit", html)
        self.assertIn("60 MB", html)
        self.assertIn("administrador", html.lower())

    def test_from_path_copy_validates_package(self):
        # Simula a ação from_path do servidor: o pacote já está no PC, então o
        # servidor só COPIA o arquivo para a pasta do job (streaming, sem POST)
        # e valida — sem esbarrar no teto de 60 MB.
        import shutil as _sh
        ext = tempfile.mkdtemp()
        doc = os.path.join(ext, "cap1.md")
        with open(doc, "w", encoding="utf-8") as f:
            f.write("Kael\n")
        u = lore.create_universe("Solaris", owner="ana")
        lore.link_path(u["id"], ext, owner="ana", is_admin=False)
        col = px.collect_project(u["id"], owner="ana", is_admin=False)
        src, mf = px.build_package(col, owner="ana", out_path=os.path.join(self.tmp, "orig.btproj.zip"))
        job_dir = os.path.join(self.tmp, "job")
        os.makedirs(job_dir, exist_ok=True)
        _sh.copyfile(src, os.path.join(job_dir, "package.btproj.zip"))
        mf2, _ = px.validate_package(os.path.join(job_dir, "package.btproj.zip"))
        self.assertEqual(mf2["format"], "biazzitech-project")
        self.assertEqual(mf2["version"], 1)


class SingleSelectorTests(unittest.TestCase):
    """Simplificação da tela de importação (decisão do Fausto): UM selecionador
    só, com detecção do ambiente — localhost copia por caminho, rede faz
    upload em partes com a mensagem de limite só nesse caso."""

    def _repo_root(self):
        return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def _read(self, rel):
        with open(os.path.join(self._repo_root(), rel), encoding="utf-8") as f:
            return f.read()

    def test_ui_single_selector_mode_detection(self):
        js = self._read(os.path.join("ui", "project_transfer.js"))
        # Detecção localhost ESTRITA no JS (nada de LAN/Tailscale aqui).
        for host in ("localhost", "127.0.0.1", "::1"):
            self.assertIn(host, js)
        self.assertIn("ptIsLocalHost", js)
        self.assertIn("ptLoadPackage", js)
        self.assertIn("ptPickPackageFile", js)
        self.assertIn("ptUpdateImportMode", js)
        # Um botão único de ação; os dois botões separados sumiram do JS.
        self.assertIn("Ler pacote do PC", js)
        html = self._read("studio_ui.html")
        self.assertIn("pt-import-load", html)
        self.assertIn("pt-import-pick", html)
        self.assertIn("pt-import-local-note", html)
        self.assertIn("ptLoadPackage()", html)
        self.assertIn("ptPickPackageFile()", html)
        # A duplicidade antiga sumiu: não há mais o segundo bloco "Ou caminho...".
        self.assertNotIn("Ou caminho do pacote no PC", html)
        self.assertNotIn("ptUploadPackage()", html)
        self.assertNotIn("ptImportFromPath()", html)
        # A mensagem de limite continua existindo (só aparece no modo rede).
        self.assertIn("pt-import-limit", html)
        self.assertIn("Contate o administrador", html)

    def test_server_from_path_strict_local_403_and_pick_file(self):
        srv = self._read("studio_server.py")
        # from_path recusado com 403 fora do localhost (antes era ValueError -> 400).
        self.assertIn("Importar por caminho só funciona no PC local ou para administradores logados", srv)
        self.assertIn("O seletor de arquivos do PC só funciona no PC local (localhost)", srv)
        # Nova ação pick_file: diálogo comum do PC, com askopenfilename.
        self.assertIn('act == "pick_file"', srv)
        self.assertIn("askopenfilename", srv)
        self.assertIn(".btproj.zip", srv)
        # O teto global não mudou.
        self.assertIn("MAX_BODY = 60 * 1024 * 1024", srv)



class SuggestDestTests(unittest.TestCase):
    """Destino automático na importação: depois de ler o pacote, a tela puxa
    o destino do projeto correspondente (update) ou sugere uma pasta nova —
    nunca deixa o campo vazio sem sugestão."""

    def setUp(self):
        clear_data()
        self.tmp = tempfile.mkdtemp()

    def _package(self, name="Crônicas de Solaris", uid="abc123"):
        ext = tempfile.mkdtemp()
        doc = os.path.join(ext, "cap1.md")
        with open(doc, "w", encoding="utf-8") as f:
            f.write("Kael\n")
        u = lore.create_universe(name, owner="ana")
        lore.link_path(u["id"], ext, owner="ana", is_admin=False)
        col = px.collect_project(u["id"], owner="ana", is_admin=False)
        out, mf = px.build_package(col, owner="ana", out_path=os.path.join(self.tmp, "p.btproj.zip"))
        mf["universe"]["id"] = uid
        return out, mf, ext, u

    def test_matched_by_id_fills_existing_folder(self):
        with tempfile.TemporaryDirectory() as ext:
            u = lore.create_universe("PorId", owner="ana")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            sug = px.suggest_destination({"universe": {"id": u["id"], "name": "Outro Nome"}},
                                          owner="ana", is_admin=False)
            self.assertTrue(sug["matched"])
            self.assertEqual(sug["dest"], ext)
            self.assertEqual(sug["universe_id"], u["id"])

    def test_reimport_suggests_existing_dest_by_name(self):
        out, mf, ext, u = self._package(uid="abc123")
        # O projeto correspondente já existe neste ambiente, na pasta ext.
        dest = os.path.join(self.tmp, "outro")
        px.apply_import(out, dest, owner="bob", is_admin=False)
        # Simula reimportar o mesmo pacote: o universo agora existe com id novo,
        # mas o nome bate — o destino sugerido é a pasta dele (o destino da 1ª).
        sug = px.suggest_destination(mf, owner="bob", is_admin=False)
        self.assertTrue(sug["matched"])
        self.assertEqual(sug["dest"], dest)
        self.assertIn("correspondente", sug["message"])

    def test_matched_by_name_when_id_differs(self):
        out, mf, ext, u = self._package()
        mf["universe"]["id"] = "id-diferente"
        sug = px.suggest_destination(mf, owner="ana", is_admin=False)
        self.assertTrue(sug["matched"])
        self.assertEqual(sug["dest"], ext)
        self.assertEqual(sug["universe_name"], "Crônicas de Solaris")

    def test_matched_linked_file_suggests_its_folder(self):
        with tempfile.TemporaryDirectory() as ext:
            doc = os.path.join(ext, "cap1.md")
            with open(doc, "w", encoding="utf-8") as f:
                f.write("x")
            u = lore.create_universe("SóArquivo", owner="ana")
            lore.link_path(u["id"], doc, owner="ana", is_admin=False)
            sug = px.suggest_destination({"universe": {"id": u["id"], "name": "SóArquivo"}},
                                          owner="ana", is_admin=False)
            self.assertTrue(sug["matched"])
            self.assertEqual(sug["dest"], ext)

    def test_no_match_suggests_new_folder_with_project_name(self):
        sug = px.suggest_destination({"universe": {"id": "inexistente", "name": "Projeto Novo"}},
                                     owner="bob", is_admin=False)
        self.assertFalse(sug["matched"])
        self.assertTrue(sug["dest"])
        self.assertIn("Projeto-Novo", sug["dest"])
        self.assertEqual(os.path.basename(os.path.dirname(sug["dest"])).lower(), "projetos")

    def test_no_match_never_empty(self):
        sug = px.suggest_destination({"universe": {}}, owner="bob", is_admin=False)
        self.assertTrue(sug["dest"])
        self.assertIn("projeto", sug["dest"].lower())



class UxFixTests(unittest.TestCase):
    """Correção da UX testada pelo Fausto: destino automático e Buscar que
    funciona. O diálogo tkinter NÃO pode rodar na thread do pedido (abre atrás
    do navegador / trava sem display); o padrão certo é o subprocesso, como
    /api/doc/pick-file já fazia."""

    def _repo_root(self):
        return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def _read(self, rel):
        with open(os.path.join(self._repo_root(), rel), encoding="utf-8") as f:
            return f.read()

    def test_server_dialog_runs_in_subprocess_not_request_thread(self):
        srv = self._read("studio_server.py")
        self.assertIn("def _tk_file_dialog", srv)
        self.assertIn("subprocess.run([sys.executable", srv)
        self.assertIn("topmost", srv)
        self.assertIn("timeout=120", srv)
        # pick_file / pick_folder do projeto usam o helper — nada de tk.Tk()
        # direto na thread do pedido nesses caminhos.
        self.assertIn('_tk_file_dialog(\n                        "open", "Escolha o pacote .btproj"', srv)
        self.assertIn("json.dumps(p or '', ensure_ascii=True)", srv)
        self.assertIn('_tk_file_dialog("folder", "Selecione a pasta de destino do projeto")', srv)
        self.assertIn('_tk_file_dialog("folder", "Selecione a pasta para vincular (sem copiar)")', srv)
        # Ação nova de destino automático.
        self.assertIn('act == "suggest_dest"', srv)
        self.assertIn("suggest_destination(mf", srv)

    def test_js_suggests_dest_after_loading_package(self):
        js = self._read(os.path.join("ui", "project_transfer.js"))
        self.assertIn("ptSuggestDest", js)
        self.assertIn("suggest_dest", js)
        # Depois de ler o pacote (upload, partes e from_path), o destino é puxado.
        self.assertEqual(js.count("await window.ptSuggestDest();"), 3)
        self.assertIn("pt-dest-hint", js)
        # Buscar com feedback e timeout, em vez de silêncio.
        self.assertIn("Abrindo o diálogo do PC", js)
        self.assertIn("AbortController", js)
        self.assertIn("barra de tarefas", js)
        html = self._read("studio_ui.html")
        self.assertIn("pt-dest-hint", html)

    def test_tk_dialog_fails_fast_with_clear_message_headless(self):
        # Sem display (como aqui), o helper falha rápido com RuntimeError claro,
        # em vez de travar o pedido — é o comportamento que a tela precisa para
        # mostrar "digite ou cole o caminho" em vez de ficar em silêncio.
        from subprocess import CompletedProcess
        from unittest.mock import patch

        # Não importa o módulo inteiro (dependências pesadas): extrai só a função.
        src = self._read("studio_server.py")
        start = src.index("def _tk_file_dialog")
        end = src.index("def _load_custom_rigs")
        ns = {"__name__": "x"}
        exec("import sys\n" + src[start:end], ns)
        with patch("subprocess.run", return_value=CompletedProcess([], 1, stdout="", stderr="no display")):
            with self.assertRaises(RuntimeError) as ctx:
                ns["_tk_file_dialog"]("open", "Teste", timeout=15)
        self.assertIn("Digite ou cole o caminho", str(ctx.exception))


class RoundtripTests(unittest.TestCase):
    """Regressão do bug do Fausto (2026-12-04): exportar o projeto exemplo
    e importar de volta no MESMO ambiente marcava TODOS os arquivos como
    novos e depois os duplicava em duas pastas — clicar num selecionava o
    gêmeo na outra pasta.

    Causa raiz: a coleta andava a mesma pasta duas vezes (universo + obra)
    e prefixava o rel com o escopo ("Solaris/x" e "Livro-1/x"), então o
    mesmo arquivo virava dois itens no pacote; o plano procurava o arquivo
    em dest/escopo/arquivo, que nunca existe no disco, e marcava tudo como
    "novo"; a aplicação escrevia as duas cópias em subpastas do destino.
    Além disso, project.json / project_import.json entravam no pacote como
    conteúdo, e a árvore listava o mesmo arquivo nos dois escopos."""

    def setUp(self):
        clear_data()
        self.tmp = tempfile.mkdtemp()

    def _sample_like_fausto(self):
        """Projeto exemplo com a MESMA pasta vinculada no universo e na obra,
        como estava no ambiente do Fausto."""
        res = lore.create_sample_project(owner="ana")
        u = res["universe"]
        lore.link_path(u["id"], res["project_dir"], owner="ana", is_admin=False)
        return res, u

    def test_same_folder_linked_by_universe_and_work_is_collected_once(self):
        res, u = self._sample_like_fausto()
        col = px.collect_project(u["id"], owner="ana", is_admin=False)
        names = [it["name"] for it in col["items"]]
        self.assertEqual(len(names), len(set(names)))
        self.assertEqual(names.count("Capitulo_01_A_Torre.docx"), 1)
        self.assertEqual(names.count("Notas_de_Lore.md"), 1)
        # rel canônico, sem prefixo de escopo, e estável
        rels = [it["rel"] for it in col["items"]]
        self.assertEqual(len(rels), len(set(rels)))
        self.assertIn("Capitulo_01_A_Torre.docx", rels)
        self.assertFalse(any("/" in r.split("/")[0] and r.startswith("Exemplo") for r in rels))

    def test_control_files_never_collected(self):
        with tempfile.TemporaryDirectory() as ext:
            for name in ("project.json", "project_import.json", "ok.md"):
                with open(os.path.join(ext, name), "w", encoding="utf-8") as f:
                    f.write("x")
            u = lore.create_universe("Controle", owner="ana")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            self.assertEqual([it["name"] for it in col["items"]], ["ok.md"])

    def test_roundtrip_same_environment_all_identical_no_duplicates(self):
        res, u = self._sample_like_fausto()
        col = px.collect_project(u["id"], owner="ana", is_admin=False)
        out, mf = px.build_package(col, owner="ana",
                                   out_path=os.path.join(self.tmp, "p.btproj.zip"))
        sug = px.suggest_destination(mf, owner="ana", is_admin=False)
        self.assertTrue(sug["matched"])
        self.assertEqual(sug["dest"], res["project_dir"])
        plan = px.plan_import(mf, sug["dest"], owner="ana", is_admin=False)
        self.assertTrue(plan["universe_exists"])
        statuses = {f["status"] for f in plan["files"]}
        self.assertEqual(statuses, {"identical"}, [f for f in plan["files"]])
        res2 = px.apply_import(out, sug["dest"], owner="ana", is_admin=False)
        self.assertEqual(res2["files_written"], 0)
        # nenhuma subpasta gêmea criada no destino
        subdirs = [d for d in os.listdir(sug["dest"])
                   if os.path.isdir(os.path.join(sug["dest"], d))]
        self.assertEqual(subdirs, [])
        # a árvore não duplica: cada arquivo uma vez só, no total
        tree = lore.list_project_tree(u["id"], owner="ana", is_admin=False)
        names = [f["name"] for s in tree["scopes"] for f in s["files"]]
        self.assertEqual(len(names), len(set(names)))
        self.assertEqual(tree["total_files"], len(names))
        # e só existe um universo, com uma obra
        found = [x for x in lore.list_universes(owner="ana", is_admin=False)
                 if x["name"] == "Exemplo: Crônicas de Solaris"]
        self.assertEqual(len(found), 1)
        self.assertEqual(len(found[0]["works"]), 1)

    def test_export_twice_is_stable_no_scope_doubling(self):
        # Exportar -> importar -> exportar de novo tem que dar os mesmos rels.
        # Antes, o rel ganhava um prefixo de escopo a cada volta
        # ("Solaris/x" -> "Solaris/Solaris/x").
        res, u = self._sample_like_fausto()
        col1 = px.collect_project(u["id"], owner="ana", is_admin=False)
        out, mf = px.build_package(col1, owner="ana",
                                   out_path=os.path.join(self.tmp, "p.btproj.zip"))
        dest = os.path.join(self.tmp, "destino")
        px.apply_import(out, dest, owner="bob", is_admin=False)
        uu = [x for x in lore.list_universes(owner="bob", is_admin=False)
              if x["name"] == "Exemplo: Crônicas de Solaris"][0]
        col2 = px.collect_project(uu["id"], owner="bob", is_admin=False)
        self.assertEqual(sorted(i["rel"] for i in col1["items"]),
                         sorted(i["rel"] for i in col2["items"]))

    def test_old_package_with_scope_prefix_roundtrips(self):
        # Pacote ANTIGO (rel "Solaris/cap1.md", original_rel "cap1.md"):
        # o plano tem que achar o arquivo que já está em dest/cap1.md e
        # marcar como idêntico, não como novo — e a aplicação escreve nele.
        with tempfile.TemporaryDirectory() as ext:
            doc = os.path.join(ext, "cap1.md")
            with open(doc, "w", encoding="utf-8") as f:
                f.write("Kael\n")
            u = lore.create_universe("Solaris", owner="ana")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            mf = px.build_manifest(col, owner="ana")
            # simula o pacote antigo: rel com prefixo de escopo
            for f in mf["files"]:
                f["rel"] = "Solaris/" + f["rel"]
            dest = ext  # o arquivo já está aqui, direto na pasta
            plan = px.plan_import(mf, dest, owner="ana", is_admin=False)
            self.assertEqual(plan["files"][0]["status"], "identical")
            self.assertEqual(plan["files"][0]["dest"], doc)

    def test_reimport_does_not_duplicate_events_or_conversations(self):
        with tempfile.TemporaryDirectory() as ext:
            with open(os.path.join(ext, "a.md"), "w", encoding="utf-8") as f:
                f.write("a")
            u = lore.create_universe("Solaris", owner="ana")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            lore.add_event(u["id"], "A Queda da Torre", tags=["solaris"],
                           notes="Evento de abertura.", owner="ana", is_admin=False)
            c = convs.create("ana", title="Sobre Kael")
            px.link_conversation(c["id"], u["id"], "", ("ana",))
            col = px.collect_project(u["id"], owner="ana", is_admin=False)
            out, mf = px.build_package(col, owner="ana",
                                       out_path=os.path.join(self.tmp, "p.btproj.zip"))
            dest = os.path.join(self.tmp, "destino")
            px.apply_import(out, dest, owner="bob", is_admin=False)
            px.apply_import(out, dest, owner="bob", is_admin=False)
            found = [x for x in lore.list_universes(owner="bob", is_admin=False)
                     if x["name"] == "Solaris"]
            self.assertEqual(len(found), 1)
            self.assertEqual(len(found[0]["events"]), 1)
            self.assertEqual(len(found[0]["works"]), 0)
            imported = [convs._load(cid) for cid in
                        [s["id"] for s in convs.list_for("bob", False)]]
            self.assertEqual(len([cv for cv in imported
                                  if cv.get("title") == "Sobre Kael"]), 1)

    def test_tree_does_not_duplicate_across_scopes(self):
        with tempfile.TemporaryDirectory() as ext:
            with open(os.path.join(ext, "cap1.docx"), "wb") as f:
                f.write(b"PK")
            u = lore.create_universe("Dup", owner="ana")
            lore.link_path(u["id"], ext, owner="ana", is_admin=False)
            w = lore.upsert_work(u["id"], "Livro 1", "principal", 1, owner="ana", is_admin=False)
            lore.link_path(u["id"], ext, work_id=w["id"], owner="ana", is_admin=False)
            tree = lore.list_project_tree(u["id"], owner="ana", is_admin=False)
            self.assertEqual(tree["total_files"], 1)
            names = [f["name"] for s in tree["scopes"] for f in s["files"]]
            self.assertEqual(names, ["cap1.docx"])


if __name__ == "__main__":
    unittest.main()
