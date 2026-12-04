import {saveRuleObservation} from '../lib/krx-fallback.js';

try {
  const [file,...rest]=process.argv.slice(2);
  if (!file || rest.length) throw Error('사용법: npm run kr:fallback -- 점검파일.json');
  console.log(JSON.stringify(await saveRuleObservation(file)));
} catch (error) {
  console.error(error.message);
  process.exitCode=1;
}
