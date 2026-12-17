# 仅在服务器受限目录运行。前缀用于分流，业务服务仍验完整凭据。
from pathlib import Path
import subprocess,re
conf=Path('nginx.shared-ip.conf.example').read_text()
tags=set()
for env in ('preview','production'):
 for name,kind in [('AUTH_GATEWAY_KEY','AUTH'),('SUPPLIER_GATEWAY_KEY','QUOTA')]:
  tag=subprocess.check_output(['docker','exec','roadbook-'+env+'-backend-1','node','-e','const s=process.env.'+name+';if(!/^[a-f0-9]{64}$/.test(s))process.exit(1);process.stdout.write(s.slice(0,8))'],text=True)
  assert re.fullmatch('[a-f0-9]{8}',tag) and tag not in tags
  tags.add(tag)
  conf=conf.replace('__'+env.upper()+'_'+kind+'__',tag)
assert '__' not in conf
Path('gateway.conf').write_text(conf)
