// Vercel CLI HTTP headers require an ASCII hostname on this Windows PC.
require('node:os').hostname=()=>'stock-local';
require('node:module').syncBuiltinESMExports();
