'use strict';
// What counts as a valid picture address in quiz questions and price items:
// a file served from /img/ (no ".."), or an http(s) address.
const isImageUrl = url =>
  typeof url === 'string' && !url.includes('..') && /^(\/img\/[\w\-./]+|https?:\/\/\S+)$/i.test(url);

module.exports = { isImageUrl };
