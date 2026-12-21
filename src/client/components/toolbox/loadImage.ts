import { CollageImage } from './collage';

export interface LoadedImage {
  url: string; // 缩略图使用的 Object URL，不再需要时要 revoke
  full: CollageImage; // 原图，导出时使用
  preview: CollageImage; // 缩小后的副本，预览时使用，交互更流畅
}

// 读取图片文件，并生成最长边不超过 previewMax 的预览副本
export const loadImageFile = (file: File, previewMax: number): Promise<LoadedImage> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        URL.revokeObjectURL(url);
        reject(new Error(`${file.name}：无法读取图片尺寸`));
        return;
      }
      const scale = Math.min(1, previewMax / Math.max(img.naturalWidth, img.naturalHeight));
      const pw = Math.max(1, Math.round(img.naturalWidth * scale));
      const ph = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = pw;
      canvas.height = ph;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('当前浏览器不支持 Canvas'));
        return;
      }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, pw, ph);
      resolve({
        url,
        full: { source: img, width: img.naturalWidth, height: img.naturalHeight },
        preview: { source: canvas, width: pw, height: ph },
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`${file.name}：图片解码失败`));
    };
    img.src = url;
  });
