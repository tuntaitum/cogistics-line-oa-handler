import 'dotenv/config';

async function writeRecord(fields, recordId) {
  const { LARK_APP_ID, LARK_APP_SECRET, BASE_APP_TOKEN, VOICE_DATA_TABLE_ID } = process.env;
  if (!LARK_APP_ID || !LARK_APP_SECRET || !BASE_APP_TOKEN || !VOICE_DATA_TABLE_ID) throw new Error('Missing Lark configuration');
  const auth = await fetch('https://open.larksuite.com/open-apis/auth/v3/tenant_access_token/internal/', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({app_id:LARK_APP_ID, app_secret:LARK_APP_SECRET})
  });
  const a = await auth.json();
  if (!auth.ok || a.code !== 0 || !a.tenant_access_token) throw new Error(`Lark authentication failed (${a.code})`);
  const url = `https://open.larksuite.com/open-apis/bitable/v1/apps/${BASE_APP_TOKEN}/tables/${VOICE_DATA_TABLE_ID}/records` + (recordId ? `/${encodeURIComponent(recordId)}` : '');
  const response = await fetch(url, {
    method:recordId?'PUT':'POST',
    headers:{Authorization:`Bearer ${a.tenant_access_token}`,'Content-Type':'application/json'},body:JSON.stringify({fields})
  });
  const data = await response.json();
  if (!response.ok || data.code !== 0) throw new Error(`Lark record write failed (${data.code}): ${data.msg}`);
  const id = data.data?.record?.record_id || recordId;
  if (!id) throw new Error('Lark returned no record ID');
  return id;
}
export function createContactRecord(d) {
  return writeRecord({
    'Client': d.company,
    'ชื่อผู้ติดต่อ': d.contact,
    'อีเมลผู้ติดต่อ': d.email,
    'เบอร์ผู้ติดต่อ': d.phone,
    'LINE ID': d.lineUserId,
    'Cogistics Solution': d.solutio === 'veggie'
      ?'Vegetable Industry Solutions'
      :'Food Pipeline Solutions',
    'Info Status': 'Partial'
  });
}
export function updateDetailsRecord(id,d) {
  const fields = d.solution === 'veggie' ? {
    'สินค้าที่กำลังตามหา': d.vegProduct,
    'ปัญหาฝั่งลูกค้า': d.vegPainPoints,
    'อธิบาย Solution': d.vegDetails
  } : {
    '(3PL) สินค้ากับขนาดสินค้า': d.foodProduct,
    '(3PL) จุดหมายปลายทางของสินค้า': d.foodEndpoints,
    '(3PL) ความต้องการของลูกค้า': d.foodNeeds
  };
  fields['Info Status'] = 'Complete';
  return writeRecord(fields,id);
}
