import unittest

import _env  # noqa: F401
import vectorize_svg


class TestVectorizeSvg(unittest.TestCase):
    def test_vectorize_bw_generates_valid_svg_paths(self):
        # 6x6 com um quadrado preto 2x2 no centro sobre fundo branco
        w, h = 6, 6
        rgba = bytearray()
        for y in range(h):
            for x in range(w):
                if 2 <= x <= 3 and 2 <= y <= 3:
                    rgba.extend((0, 0, 0, 255))
                else:
                    rgba.extend((255, 255, 255, 255))
        svg, count, engine = vectorize_svg.vectorize_bw(bytes(rgba), w, h, threshold=128, smoothness=0.5, use_potrace=False)
        self.assertTrue(svg.startswith("<svg"))
        self.assertIn("<path ", svg)
        self.assertIn('fill-rule="evenodd"', svg)
        self.assertEqual(engine, "native-bw")
        self.assertGreaterEqual(count, 1)

    def test_vectorize_color_separates_color_blocks(self):
        w, h = 6, 4
        rgba = bytearray()
        for y in range(h):
            for x in range(w):
                if x < 3:
                    rgba.extend((240, 20, 20, 255))
                else:
                    rgba.extend((20, 40, 240, 255))
        svg, count, engine = vectorize_svg.vectorize_color(bytes(rgba), w, h, max_colors=4, smoothness=0.5)
        self.assertTrue(svg.startswith("<svg"))
        self.assertEqual(engine, "native-color")
        self.assertGreaterEqual(count, 2)


if __name__ == "__main__":
    unittest.main()
