# Modelos 3D do Guia 3D (`EdGuide3D`)

Esta pasta contém os modelos 3D embutidos no **BiazziTech AI Studio** (incluindo o `.exe` compilado).
Cada arquivo `.js` ou `.json` aqui dentro (exceto arquivos iniciados com `_` ou `.`) é descoberto e carregado automaticamente.

---

## Como importar modelos externos (inclusive no `.exe`)

Você não precisa recompilar o `.exe` nem editar código para adicionar novos modelos:

1. **Pasta padrão do usuário:** coloque seus arquivos `.js` ou `.json` em:
   - Windows: `%USERPROFILE%\.biazzitech\models3d`
   - Linux/Termux: `~/.biazzitech/models3d`
2. **Pasta personalizada:**
   - No **Editor de Imagem → Guia 3D**, clique no botão **`📁`** ao lado do seletor de modelos e informe o caminho da sua pasta; **ou**
   - Defina a variável de ambiente `BIAZZITECH_MODELS3D=/caminho/da/pasta`.
3. Se um arquivo na pasta externa tiver o **mesmo nome** de um modelo embutido (ex.: `bust_anatomical.js`), o arquivo externo tem prioridade.

---

## Formatos suportados

### 1. Modelo Paramétrico (`.js`)
Ideal para modelos procedurais com anatomia ajustável. Use `bust_anatomical.js`, `mannequin_anatomical.js` ou `hand_anatomical.js` como referência:

```js
(function () {
  'use strict';
  if (!window.EdGuide3DModels) return;

  window.EdGuide3DModels.register({
    id: 'meu_modelo',
    name: 'Meu Modelo Customizado',
    type: 'bust', // 'mannequin' | 'bust' | 'hand'
    version: '1.0.0',
    build: function (obj, h) {
      // Retorne { joints, bones, faces, rootKey }
    }
  });
})();
```

### 2. Malha Estática / Morphs (`.json`)
Ideal para futuras exportações do Blender/MPFB2. Veja `_template_mesh.json` para o esquema completo:
- `id`, `name`, `type` (`mannequin` | `bust` | `hand`), `rootKey`
- `joints`: mapa `{ nomeJunta: [x, y, z] }`
- `bones`: lista `[{ a, b, r, poseKey }]`
- `vertices`: lista `[[x, y, z], ...]`
- `vertexPoseKeys`: (opcional) lista com o `poseKey` de cada vértice
- `faces`: lista de índices `[[i0, i1, i2, i3], ...]`
- `morphs`: (opcional) deltas esparsos `[[idx, dx, dy, dz], ...]` ligados a `obj.anatomy[chave]`

> **Dica de performance:** o Guia 3D usa Canvas 2D com ordenação por profundidade na CPU. Para manter a rotação fluida, mantenha malhas importadas entre **1.500 e 3.500 faces**.

---

## Identificação padrão das juntas (`joints` e `poseKey`)

Para que presets de pose e o arraste de juntas funcionem automaticamente, mantenha os mesmos nomes:

- **Corpo (`mannequin`):**
  - `rootKey`: `'hip'`
  - Juntas: `hip`, `chest`, `neck`, `head`, `lShoulder`, `lElbow`, `lHand`, `rShoulder`, `rElbow`, `rHand`, `lHip`, `lKnee`, `lFoot`, `rHip`, `rKnee`, `rFoot`
  - `poseKey`s: `spine`, `head`, `lArm`, `lFore`, `rArm`, `rFore`, `lThigh`, `lShin`, `rThigh`, `rShin`
- **Busto (`bust`):**
  - `rootKey`: `'hip'`
  - Juntas: `hip`, `chest`, `head`
  - `poseKey`s: `spine`, `head`
- **Mão (`hand`):**
  - `rootKey`: `'wrist'`
  - `poseKey`s: `thumbA`, `thumbB`, `indexA`, `indexB`, `midA`, `midB`, `ringA`, `ringB`, `pinkyA`, `pinkyB`
