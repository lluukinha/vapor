const fs = require('fs');
const path = require('path');

const source = path.resolve(__dirname, '../angular/dist/angular');
const target = path.resolve(__dirname, '../renderer');

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;

  fs.mkdirSync(dest, { recursive: true });

  for (const file of fs.readdirSync(src)) {
    const srcPath = path.join(src, file);
    const destPath = path.join(dest, file);

    if (fs.statSync(srcPath).isDirectory()) {
      copyRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// limpa renderer antes
fs.rmSync(target, { recursive: true, force: true });

copyRecursive(source, target);

console.log('✅ Angular build copiado para renderer/');
