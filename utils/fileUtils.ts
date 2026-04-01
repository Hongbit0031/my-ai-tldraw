
const MAX_IMAGE_DIMENSION = 1024;
const JPEG_QUALITY = 0.85;

const getMimeFromDataUrl = (dataUrl: string) => {
    const match = dataUrl.match(/^data:([^;]+);base64,/i);
    return match?.[1] || 'image/jpeg';
};

const loadImageFromDataUrl = (dataUrl: string): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (error) => reject(error);
        img.src = dataUrl;
    });
};

const resizeImageDataUrl = async (dataUrl: string): Promise<{ dataUrl: string; mimeType: string }> => {
    const img = await loadImageFromDataUrl(dataUrl);
    const width = img.width;
    const height = img.height;
    const maxSide = Math.max(width, height);

    if (maxSide <= MAX_IMAGE_DIMENSION) {
        return { dataUrl, mimeType: getMimeFromDataUrl(dataUrl) };
    }

    const scale = MAX_IMAGE_DIMENSION / maxSide;
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to create canvas context for image resize.');

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    const outputDataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    return { dataUrl: outputDataUrl, mimeType: 'image/jpeg' };
};

export const fileToDataUrl = async (file: File): Promise<{ dataUrl: string; mimeType: string }> => {
    const originalDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                resolve(reader.result);
            } else {
                reject(new Error('Failed to read file as a data URL.'));
            }
        };
        reader.onerror = (error) => reject(error);
        reader.readAsDataURL(file);
    });

    try {
        return await resizeImageDataUrl(originalDataUrl);
    } catch (error) {
        return { dataUrl: originalDataUrl, mimeType: file.type };
    }
};

export const dataUrlToImage = (dataUrl: string): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (e) => reject(e);
        img.src = dataUrl;
    });
};

export const downloadDataUrl = (dataUrl: string, filename: string) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
};
