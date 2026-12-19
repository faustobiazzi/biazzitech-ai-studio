import os, pathlib, tempfile, unittest
ROOT = pathlib.Path(__file__).resolve().parent.parent
def load(p): return (ROOT/p).read_text(encoding="utf-8")

class TestGalleryProjects(unittest.TestCase):
    def test_controls_not_squeezed(self):
        css, html = load("ui/studio.css"), load("studio_ui.html")
        self.assertIn(".gallery-controls", css)
        self.assertIn("flex: 0 0 auto", css)
        self.assertIn("min-height: 38px", css)
        self.assertIn('id="gallery-source"', html)
        self.assertIn('id="gallery-project-tree"', html)
    def test_tree_sidebar_collapsible(self):
        css, html, js = load("ui/studio.css"), load("studio_ui.html"), load("ui/studio.js")
        self.assertIn('class="gallery-body"', html)
        self.assertIn('id="gallery-project-sidebar"', html)
        self.assertIn('id="gallery-tree-toggle"', html)
        self.assertLess(html.index('id="gallery-project-sidebar"'), html.index('id="image-gallery"'))
        for x in [".gallery-body {", ".gallery-project-sidebar { flex: 0 0 280px",
                  ".gallery-project-sidebar.collapsed { flex-basis: 44px",
                  ".gallery-body #image-gallery { flex: 1 1 auto"]:
            self.assertIn(x, css)
        for x in ["toggleGalleryProjectTree", "bt_gallery_tree_collapsed", "aria-expanded"]:
            self.assertIn(x, js)
    def test_project_images_and_tree_js(self):
        js = load("ui/studio.js")
        for s in ["buildProjectImageCard", "renderGalleryProjectTree", "loadProjectGalleryImages",
                  "/api/project/gallery-images", "/api/project/thumb?w=320", "projOpenFile"]:
            self.assertIn(s, js)
    def test_save_original_copy_ui(self):
        html, js, srv = load("studio_ui.html"), load("ui/pixel_editor.js"), load("studio_server.py")
        self.assertIn("Salvar no arquivo original do projeto (com backup)", html)
        self.assertIn("Salvar como cópia / .btpic", html)
        self.assertIn("ed-exp-dest-path", html)
        self.assertIn("Sobrescrever o arquivo original do projeto?", js)
        self.assertIn("/api/project/save-image", srv)
        self.assertIn("_can_access_server_files", srv.split("/api/project/save-image")[1][:400])
    def test_list_project_gallery_images(self):
        import lore_universe as lu
        with tempfile.TemporaryDirectory() as td:
            img = os.path.join(td, "sub"); os.makedirs(img)
            pathlib.Path(img, "a.png").write_bytes(b"x")
            pathlib.Path(td, "b.txt").write_text("x")
            orig_list, orig_tree = lu.list_universes, lu.list_project_tree
            lu.list_universes = lambda owner="", is_admin=True: [
                {"id": "u1", "name": "Universo-Exemplo", "works": [
                    {"id": "w1", "title": "Obra-Pai", "parent_id": None, "depth": 0, "order": 1},
                    {"id": "w2", "title": "Obra-Filha", "parent_id": "w1", "depth": 1, "order": 2}]}]
            lu.list_project_tree = lambda uid, owner="", is_admin=True, limit_files=400: {"scopes": [
                {"work_id": "w2", "title": "Obra-Filha", "parent_id": "w1", "depth": 1, "files": [
                    {"name": "a.png", "rel": "sub/a.png", "path": os.path.join(img, "a.png"), "ext": ".png"},
                    {"name": "b.txt", "rel": "b.txt", "path": os.path.join(td, "b.txt"), "ext": ".txt"}]}]}
            try:
                r = lu.list_project_gallery_images()
            finally:
                lu.list_universes, lu.list_project_tree = orig_list, orig_tree
            self.assertEqual(len(r["images"]), 1)
            self.assertEqual(r["images"][0]["folder"], "sub")
            self.assertEqual(r["images"][0]["work_title"], "Obra-Filha")
            self.assertEqual(r["universes"][0]["works"][1]["parent_id"], "w1")
    def test_thumb_grid_scroll_and_size_control(self):
        css, html, js = load("ui/studio.css"), load("studio_ui.html"), load("ui/studio.js")
        for x in ["--gallery-thumb-size: 128px", "grid-template-columns: repeat(auto-fill, var(--gallery-thumb-size))",
                  "grid-auto-rows: max-content", "overflow-y: auto", "scrollbar-gutter: stable",
                  "aspect-ratio: 1 / 1", "min-height: var(--gallery-thumb-size, 128px)", "object-fit: cover"]:
            self.assertIn(x, css)
        self.assertNotIn("#image-gallery { flex: none !important; overflow: visible !important; }", css)
        for x in ['id="gallery-thumb-smaller"', 'id="gallery-thumb-larger"',
                  'id="gallery-thumb-size-value"', "changeGalleryThumbSize(-1)", "changeGalleryThumbSize(1)"]:
            self.assertIn(x, html)
        for x in ["[32, 64, 128, 256, 320]", "bt_gallery_thumb_size", "applyGalleryThumbSize",
                  "localStorage.setItem('bt_gallery_thumb_size'"]:
            self.assertIn(x, js)
    def test_card_actions_in_context_menu(self):
        js, css = load("ui/studio.js"), load("ui/studio.css")
        # cartao so imagem+descricao: nenhuma fileira de botoes de acao
        self.assertNotIn("img-actions", js)
        self.assertNotIn("'Salvo em: ' + data.saved_path", js)
        for x in ["attachGalleryCardMenu", "showGalleryCardMenu", "gallery-card-menu",
                  "contextmenu", "Shift+F10", "ContextMenu", "aria-haspopup",
                  "img-card-menu-btn", "'⋯'", "ArrowDown", "Escape"]:
            self.assertIn(x, js)
        self.assertIn(".img-card-menu-btn", css)
        # geradas: todas as acoes preservadas no menu
        for x in ["Reutilizar prompt", "Corrigir", "Abrir", "Animar local", "História",
                  "Compartilhar", "Usar como referência", "Animar com IA", "Godot",
                  "Baixar", "Copiar caminho", "Propriedades", "Excluir"]:
            self.assertIn(x, js)
        # projetos: equivalentes aplicaveis
        for x in ["importProjectImageToGallery", "Importar para a galeria",
                  "Revelar no Explorer", "Abrir com editor do sistema",
                  "fetchProjectImageData", "reference_data: d0.data_url",
                  "image_data_url: d.data_url", "/api/project/file-action"]:
            self.assertIn(x, js)
        # prompt so quando metadados existem
        self.assertIn("...(im.prompt ? [", js)
        self.assertIn("_gallery_image_metadata", load("lore_universe.py"))
        self.assertIn("image_data_url", load("studio_server.py"))
    def test_project_metadata_sidecar(self):
        import json as _json
        import lore_universe as lu
        with tempfile.TemporaryDirectory() as td:
            img = pathlib.Path(td, "a.png"); img.write_bytes(b"x")
            pathlib.Path(td, "a.json").write_text(_json.dumps(
                {"prompt": "um corvo", "provider": "pollinations",
                 "settings": {"model": "flux"}}), encoding="utf-8")
            meta = lu._gallery_image_metadata(str(img))
            self.assertEqual(meta["prompt"], "um corvo")
            self.assertEqual(meta["settings"]["model"], "flux")
            bare = pathlib.Path(td, "b.png"); bare.write_bytes(b"x")
            self.assertEqual(lu._gallery_image_metadata(str(bare)), {})
    def test_universe_scope_never_steals_work_files(self):
        # Regressao 2026-12-18: universo vincula pasta-mae + dossie longo
        # na raiz; pelo criterio caminho-mais-longo ele era varrido antes
        # das obras e roubava Obra-Principal/Sequencia/Acessorias (obras
        # zeradas, pastas duplicadas sob o universo na galeria).
        import lore_universe as lu
        with tempfile.TemporaryDirectory() as td:
            work = os.path.join(td, "Obra-Principal"); os.makedirs(work)
            for n in ("a.jpg", "b.psd", "c.bmp", "d.tif"):
                pathlib.Path(work, n).write_bytes(b"x")
            pathlib.Path(td, "DOSSIE_CANONE_E_ROTEIRO_UNIVERSO-EXEMPLO.md").write_text("x")
            pathlib.Path(td, "solta.png").write_bytes(b"x")
            orig = lu._load
            lu._load = lambda: {"universes": [{"id": "u", "name": "Universo-Exemplo",
                "project_dir": "", "events": [],
                "linked_paths": [td, os.path.join(td, "DOSSIE_CANONE_E_ROTEIRO_UNIVERSO-EXEMPLO.md")],
                "works": [{"id": "g", "title": "obra-principal", "order": 1,
                           "linked_paths": [work]}]}]}
            try:
                tree = lu.list_project_tree("u")
            finally:
                lu._load = orig
            by = {sc["title"]: sc for sc in tree["scopes"]}
            self.assertEqual(by["obra-principal"]["total_count"], 4)
            self.assertEqual({f["name"] for f in by["obra-principal"]["files"]},
                             {"a.jpg", "b.psd", "c.bmp", "d.tif"})
            # universo fica so com o resto da raiz, sem duplicar a obra
            self.assertEqual({f["name"] for f in by["Universo-Exemplo"]["files"]},
                             {"DOSSIE_CANONE_E_ROTEIRO_UNIVERSO-EXEMPLO.md", "solta.png"})
            for ext in (".psd", ".bmp", ".tif", ".tiff"):
                self.assertIn(ext, lu.GALLERY_IMAGE_EXTS)
                self.assertIn(ext, lu.PROJECT_FILE_EXTS)

    def test_version(self):
        self.assertEqual(load("VERSION").strip(), "1.13.2")
        self.assertIn("v1.13.2 (Atual)", load("studio_ui.html"))

if __name__ == "__main__":
    unittest.main()