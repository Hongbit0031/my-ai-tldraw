/**
 * rasterize.ts — 将画布元素转为光栅图像（PNG）
 *
 * 从 App.tsx 提取，消除两份几乎相同的 SVG→Canvas 代码。
 * 所有函数都是纯工具函数，不依赖 React。
 */

import type { Element, ImageElement, VideoElement, PathElement, Point } from '../types';

// ─── 内部工具 ──────────────────────────────────────────────────────────────────

type Bounds = { x: number; y: number; width: number; height: number };

/**
 * 计算单个元素的包围盒（包含递归 group 展开）
 */
export function getElementBounds(element: Element, allElements: Element[] = []): Bounds {
    if (element.type === 'group') {
        const children = allElements.filter(el => el.parentId === element.id);
        if (children.length === 0) {
            return { x: element.x, y: element.y, width: element.width, height: element.height };
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        children.forEach(child => {
            const b = getElementBounds(child, allElements);
            minX = Math.min(minX, b.x);
            minY = Math.min(minY, b.y);
            maxX = Math.max(maxX, b.x + b.width);
            maxY = Math.max(maxY, b.y + b.height);
        });
        return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }

    if (
        element.type === 'image' ||
        element.type === 'shape' ||
        element.type === 'text' ||
        element.type === 'video' ||
        element.type === 'generationNode'
    ) {
        return { x: element.x, y: element.y, width: element.width, height: element.height };
    }

    if (element.type === 'arrow' || element.type === 'line') {
        const { points } = element;
        return {
            x: Math.min(points[0].x, points[1].x),
            y: Math.min(points[0].y, points[1].y),
            width: Math.abs(points[1].x - points[0].x),
            height: Math.abs(points[1].y - points[0].y),
        };
    }

    // path
    const { points } = element;
    if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
    let minX = points[0].x, maxX = points[0].x;
    let minY = points[0].y, maxY = points[0].y;
    for (const p of points) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * 将单个元素序列化为 SVG 字符串（带偏移量），支持所有可光栅化类型。
 * Image / Video / Group / GenerationNode 不支持，返回空字符串。
 */
function elementToSvgString(
    element: Exclude<Element, ImageElement | VideoElement>,
    offsetX: number,
    offsetY: number
): string {
    switch (element.type) {
        case 'path': {
            const pts = element.points.map(p => ({ x: p.x + offsetX, y: p.y + offsetY }));
            const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
            return `<path d="${d}" stroke="${element.strokeColor}" stroke-width="${element.strokeWidth}" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${element.strokeOpacity ?? 1}" />`;
        }
        case 'shape': {
            const sx = element.x + offsetX;
            const sy = element.y + offsetY;
            const props = `transform="translate(${sx}, ${sy})" fill="${element.fillColor}" stroke="${element.strokeColor}" stroke-width="${element.strokeWidth}"`;
            if (element.shapeType === 'rectangle') {
                const r = element.borderRadius ?? 0;
                return `<rect width="${element.width}" height="${element.height}" rx="${r}" ry="${r}" ${props} />`;
            }
            if (element.shapeType === 'circle') {
                const rx = element.width / 2;
                const ry = element.height / 2;
                return `<ellipse cx="${rx}" cy="${ry}" rx="${rx}" ry="${ry}" ${props} />`;
            }
            if (element.shapeType === 'triangle') {
                return `<polygon points="${element.width / 2},0 0,${element.height} ${element.width},${element.height}" ${props} />`;
            }
            return '';
        }
        case 'arrow': {
            const [start, end] = element.points;
            const angle = Math.atan2(end.y - start.y, end.x - start.x);
            const headLength = element.strokeWidth * 4;
            const arrowHeadHeight = headLength * Math.cos(Math.PI / 6);
            const lineEnd = {
                x: end.x - arrowHeadHeight * Math.cos(angle),
                y: end.y - arrowHeadHeight * Math.sin(angle),
            };
            const hp1 = {
                x: end.x - headLength * Math.cos(angle - Math.PI / 6),
                y: end.y - headLength * Math.sin(angle - Math.PI / 6),
            };
            const hp2 = {
                x: end.x - headLength * Math.cos(angle + Math.PI / 6),
                y: end.y - headLength * Math.sin(angle + Math.PI / 6),
            };
            return [
                `<line x1="${start.x + offsetX}" y1="${start.y + offsetY}" x2="${lineEnd.x + offsetX}" y2="${lineEnd.y + offsetY}"`,
                `  stroke="${element.strokeColor}" stroke-width="${element.strokeWidth}" stroke-linecap="round" />`,
                `<polygon points="${end.x + offsetX},${end.y + offsetY} ${hp1.x + offsetX},${hp1.y + offsetY} ${hp2.x + offsetX},${hp2.y + offsetY}"`,
                `  fill="${element.strokeColor}" />`,
            ].join('\n');
        }
        case 'line': {
            const [start, end] = element.points;
            return `<line x1="${start.x + offsetX}" y1="${start.y + offsetY}" x2="${end.x + offsetX}" y2="${end.y + offsetY}" stroke="${element.strokeColor}" stroke-width="${element.strokeWidth}" stroke-linecap="round" />`;
        }
        case 'text': {
            const tx = element.x + offsetX;
            const ty = element.y + offsetY;
            const escaped = element.text.replace(/\n/g, '<br />');
            return `<foreignObject x="${tx}" y="${ty}" width="${element.width}" height="${element.height}"><div xmlns="http://www.w3.org/1999/xhtml" style="font-size:${element.fontSize}px;color:${element.fontColor};width:100%;height:100%;word-break:break-word;font-family:sans-serif;padding:0;margin:0;line-height:1.2;">${escaped}</div></foreignObject>`;
        }
        // group / generationNode 不做光栅化
        default:
            return '';
    }
}

/**
 * SVG 字符串 → canvas → PNG data URL（共享逻辑）
 */
function svgToCanvas(
    svgContent: string,
    svgWidth: number,
    svgHeight: number
): Promise<{ href: string; mimeType: 'image/png'; width: number; height: number }> {
    return new Promise((resolve, reject) => {
        const fullSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}">${svgContent}</svg>`;
        const svgDataUrl = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(fullSvg)))}`;

        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = svgWidth;
            canvas.height = svgHeight;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                return reject(new Error('Could not get canvas 2D context.'));
            }
            ctx.drawImage(img, 0, 0);
            resolve({
                href: canvas.toDataURL('image/png'),
                mimeType: 'image/png',
                width: svgWidth,
                height: svgHeight,
            });
        };
        img.onerror = err => reject(new Error(`Failed to load SVG into image: ${err}`));
        img.src = svgDataUrl;
    });
}

// ─── 公开 API ──────────────────────────────────────────────────────────────────

const PADDING = 10;

/**
 * 将单个元素光栅化为 PNG。
 * 不支持 ImageElement / VideoElement（直接拿 href 即可）。
 */
export function rasterizeElement(
    element: Exclude<Element, ImageElement | VideoElement>
): Promise<{ href: string; mimeType: 'image/png' }> {
    const bounds = getElementBounds(element);
    if (bounds.width <= 0 || bounds.height <= 0) {
        return Promise.reject(new Error('Cannot rasterize element with zero or negative dimensions.'));
    }

    const svgWidth = bounds.width + PADDING * 2;
    const svgHeight = bounds.height + PADDING * 2;
    const offsetX = -bounds.x + PADDING;
    const offsetY = -bounds.y + PADDING;

    const svgContent = elementToSvgString(element, offsetX, offsetY);
    return svgToCanvas(svgContent, svgWidth, svgHeight);
}

/**
 * 将多个元素合并光栅化为一张 PNG（保留相对位置关系）。
 */
export function rasterizeElements(
    elements: Exclude<Element, ImageElement | VideoElement>[]
): Promise<{ href: string; mimeType: 'image/png'; width: number; height: number }> {
    if (elements.length === 0) {
        return Promise.reject(new Error('No elements to rasterize.'));
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const el of elements) {
        const b = getElementBounds(el);
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.width);
        maxY = Math.max(maxY, b.y + b.height);
    }

    const combinedWidth = maxX - minX;
    const combinedHeight = maxY - minY;
    if (combinedWidth <= 0 || combinedHeight <= 0) {
        return Promise.reject(new Error('Cannot rasterize elements with zero or negative dimensions.'));
    }

    const svgWidth = combinedWidth + PADDING * 2;
    const svgHeight = combinedHeight + PADDING * 2;
    const offsetX = -minX + PADDING;
    const offsetY = -minY + PADDING;

    const svgContent = elements.map(el => elementToSvgString(el, offsetX, offsetY)).join('');
    return svgToCanvas(svgContent, svgWidth, svgHeight);
}

/**
 * 将蒙版路径光栅化为黑白图（用于图片局部 inpaint）。
 * 黑色 = 保留区域，白色 = 重绘区域。
 */
export function rasterizeMask(
    maskPaths: import('../types').PathElement[],
    baseImage: ImageElement
): Promise<{ href: string; mimeType: 'image/png' }> {
    return new Promise((resolve, reject) => {
        const { width, height, x: imageX, y: imageY } = baseImage;
        if (width <= 0 || height <= 0) {
            return reject(new Error('Base image has invalid dimensions.'));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return reject(new Error('Could not get canvas context for mask.'));
        }

        // 黑色底 = 保留区域
        ctx.fillStyle = 'black';
        ctx.fillRect(0, 0, width, height);

        // 白色笔迹 = 重绘区域
        ctx.strokeStyle = 'white';
        ctx.fillStyle = 'white';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        for (const path of maskPaths) {
            ctx.lineWidth = path.strokeWidth;
            ctx.beginPath();
            if (path.points.length === 1) {
                const p = path.points[0];
                ctx.arc(p.x - imageX, p.y - imageY, path.strokeWidth / 2, 0, 2 * Math.PI);
                ctx.fill();
            } else if (path.points.length > 1) {
                ctx.moveTo(path.points[0].x - imageX, path.points[0].y - imageY);
                for (let i = 1; i < path.points.length; i++) {
                    ctx.lineTo(path.points[i].x - imageX, path.points[i].y - imageY);
                }
                ctx.stroke();
            }
        }

        resolve({ href: canvas.toDataURL('image/png'), mimeType: 'image/png' });
    });
}
