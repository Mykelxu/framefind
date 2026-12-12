# Third-party material

## Film excerpt and derived images

`web/public/demo/sample.mp4`, its poster, and thumbnails are adapted from **Big Buck Bunny**.

© 2008 Blender Foundation / www.bigbuckbunny.org. Licensed under [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/).

Original project and terms: https://peach.blender.org/about/

Source: https://download.blender.org/demo/movies/BBB/bbb_sunflower_1080p_30fps_normal.mp4.zip

Changes: excerpted seconds 30–150, resized, re-encoded, sampled into still frames, and used to compute image embeddings. The film's creators do not endorse FrameFind.

## Model

CLIP ViT-B/32 is a pretrained OpenAI model, used through Hugging Face Transformers. Weights are not distributed in this repository. See its [model card](https://huggingface.co/openai/clip-vit-base-patch32) and [original repository](https://github.com/openai/CLIP) for model documentation and license information.

## Software

Dependencies retain their respective licenses. FFmpeg is supplied by `imageio-ffmpeg`; see that package's bundled license information and https://ffmpeg.org/legal.html.

DM Sans and Manrope are bundled through Fontsource under the SIL Open Font License 1.1. Copies are served with the demo in `web/public/licenses/DM-Sans-OFL.txt` and `web/public/licenses/Manrope-OFL.txt`.
