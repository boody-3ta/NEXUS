const MB = 1024 * 1024;
const GB = 1024 * MB;

export const CONFIG = {
  bucketName: 'nexus-files-boody2026',
  smallBucket: 'nexus-chat-small',
  smallPrefix: 'small/',
  smallMaxBytes: 50 * MB,
  maxBytes: 800 * MB,
  supabaseCapBytes: 1 * GB,
  b2CapBytes: 10 * GB,
  b2AuthUrl: 'https://api.backblazeb2.com/b2api/v2/b2_authorize_account',
  downloadSeconds: 3600,
  b2CacheMs: 20 * 60 * 60 * 1000,
  origins: ['https://boody-3ta.github.io'],
  secretNames: {
    keyId: 'B2_KEY_ID',
    keySecret: 'B2_APPLICATION_KEY'
  },
  types: {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    txt: 'text/plain',
    csv: 'text/csv',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime'
  }
};
