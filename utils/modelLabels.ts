const IMAGE_MODEL_LABELS: Record<string, string> = {
    'gemini-3.1-flash-image-preview': 'Nano Banana 2',
    'gemini-3-pro-image-preview': 'Nano Banana Pro',
    'gemini-2.5-flash-image-preview': 'Nano Banana',
    'gemini-2.5-flash-image': 'Nano Banana',
    'imagen-4.0-generate-001': 'Imagen 4',
};

export function getImageModelDisplayName(modelId?: string): string {
    if (!modelId) return '选择图片模型';
    return IMAGE_MODEL_LABELS[modelId] || modelId;
}
