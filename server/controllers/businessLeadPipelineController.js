const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { encrypt,decrypt } = require('../utils/encryption');
const noteContext = (leadId,noteId) => ({purpose:'identity',table:'business_lead_notes',column:'note_ciphertext',rowId:`${leadId}:${noteId}`});
const stages = ['pending','quoted','accepted','rejected','completed','cancelled'];
const leadRead = `SELECT l.*, COALESCE(bc.display_name, CONCAT_WS(' ',u.first_name,u.last_name)) AS name,
  l.description AS service_interest, ROUND(l.budget_max*100)::bigint AS budget_cents
 FROM business_leads l JOIN users u ON u.id=l.customer_id
 LEFT JOIN business_clients bc ON bc.customer_id=l.customer_id AND bc.business_id=l.business_id AND bc.deleted_at IS NULL`;
async function appendNote(client,businessId,leadId,authorId,note) {
  const owned=await client.query('SELECT id FROM business_leads WHERE id=$1 AND business_id=$2 FOR UPDATE',[leadId,businessId]);
  if(!owned.rows.length)return false;
  // Reserve the row PK before encrypting. No plaintext or unbound placeholder
  // is ever written; each note has distinct AAD even within the same lead.
  const canonicalLeadId=owned.rows[0].id;
  const {rows:[{id:noteId}]}=await client.query("SELECT nextval(pg_get_serial_sequence('business_lead_notes','id')) AS id");
  await client.query('INSERT INTO business_lead_notes (id,lead_id,author_id,note_ciphertext) VALUES ($1,$2,$3,$4)',[noteId,canonicalLeadId,authorId,encrypt(note,noteContext(canonicalLeadId,noteId))]);
  return true;
}
async function readNotes(client,businessId,leadId) {
  const {rows}=await client.query(`SELECT n.id,n.lead_id,n.author_id,n.note_ciphertext,n.created_at FROM business_lead_notes n
    JOIN business_leads l ON l.id=n.lead_id WHERE n.lead_id=$1 AND l.business_id=$2 ORDER BY n.id`,[leadId,businessId]);
  return rows.map(({note_ciphertext,lead_id,...row})=>({...row,note:decrypt(note_ciphertext,noteContext(lead_id,row.id))}));
}


exports.listLeads = async (req, res, next) => {
  const { businessId } = req.params;
  const { status, limit = 50, offset = 0 } = req.query;
  try {
    let where = 'WHERE l.business_id = $1';
    const params = [businessId];
    if (status) { where += ' AND l.status = $2'; params.push(status); }
    const rows = await pool.query(
      `${leadRead} ${where} ORDER BY l.created_at DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,
      [...params, parseInt(limit), parseInt(offset)]
    );
    const total = await pool.query(`SELECT COUNT(*) FROM business_leads l ${where}`, params);
    const summary = await pool.query(
      `SELECT status, COUNT(*) FROM business_leads WHERE business_id=$1 GROUP BY status`,
      [businessId]
    );
    res.json({ leads: rows.rows, total: parseInt(total.rows[0].count), summary: summary.rows });
  } catch (err) { next(err); }
};

exports.getLead = async (req, res, next) => {
  const { businessId } = req.params;
  const id = req.params.leadId || req.params.id;
  try {
    const row = await pool.query(`${leadRead} WHERE l.id=$1 AND l.business_id=$2`, [id, businessId]);
    if (!row.rows.length) return res.status(404).json({ error: 'Not found' });
    const quotes = await pool.query('SELECT * FROM lead_quotes WHERE lead_id=$1 ORDER BY created_at DESC', [id]);
    res.json({ ...row.rows[0], quotes: quotes.rows, notes: await readNotes(pool,businessId,id) });
  } catch (err) { next(err); }
};

exports.createLead = async (req,res,next) => {
 const {businessId}=req.params;
 const {customer_id,description,service_interest,budget_cents,notes}=req.body;
 if(typeof customer_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customer_id))return res.status(400).json({error:'customer_id is required'});
 if(notes!=null && (typeof notes!=='string'||notes.length>4000))return res.status(400).json({error:'Invalid note'});
 if(budget_cents!=null && (!Number.isSafeInteger(budget_cents)||budget_cents<0))return res.status(400).json({error:'Invalid budget'});
 try {
   const result=await withTransaction(pool,async client=>{
     const {rows}=await client.query(`INSERT INTO business_leads(business_id,customer_id,description,budget_max)
       SELECT $1,bc.customer_id,$3,$4 FROM business_clients bc
       WHERE bc.business_id=$1 AND bc.customer_id=$2 AND bc.deleted_at IS NULL RETURNING *`,
       [businessId,customer_id,description??service_interest??null,budget_cents==null?null:budget_cents/100]);
     if(!rows[0])return null;
     if(typeof notes==='string'&&notes.trim())await appendNote(client,businessId,rows[0].id,req.user.id,notes.trim());
     return rows[0];
   });
   if(!result)return res.status(404).json({error:'Customer not found in this business'});
   res.status(201).json(result);
 }catch(err){next(err);}
};
exports.updateLead = async (req,res,next) => {
 const {businessId}=req.params,id=req.params.leadId||req.params.id;
 const {description,service_interest,budget_cents,status}=req.body;
 if(status!=null&&!stages.includes(status))return res.status(400).json({error:'Invalid lead status'});
 if(budget_cents!=null&&(!Number.isSafeInteger(budget_cents)||budget_cents<0))return res.status(400).json({error:'Invalid budget'});
 try {
   const row=await pool.query(`UPDATE business_leads SET description=CASE WHEN $1 THEN $2 ELSE description END,
     budget_max=CASE WHEN $3 THEN $4 ELSE budget_max END,status=COALESCE($5,status),updated_at=NOW()
     WHERE id=$6 AND business_id=$7 RETURNING *`,
     [description!==undefined||service_interest!==undefined,description??service_interest??null,budget_cents!==undefined,budget_cents==null?null:budget_cents/100,status??null,id,businessId]);
   if(!row.rows[0])return res.status(404).json({error:'Not found'});
   res.json(row.rows[0]);
 }catch(err){next(err);}
};
exports.addNote = async(req,res,next)=>{
 const {businessId}=req.params,id=req.params.leadId||req.params.id,note=req.body.note;
 if(typeof note!=='string'||!note.trim()||note.length>4000)return res.status(400).json({error:'Valid note is required'});
 try{
   const ok=await withTransaction(pool,client=>appendNote(client,businessId,id,req.user.id,note.trim()));
   if(!ok)return res.status(404).json({error:'Not found'});
   res.json({notes:await readNotes(pool,businessId,id)});
 }catch(err){next(err);}
};

exports.deleteLead = async (req, res, next) => {
  const { businessId } = req.params;
  const id = req.params.leadId || req.params.id;
  try {
    const { rowCount } = await pool.query('DELETE FROM business_leads WHERE id=$1 AND business_id=$2', [id, businessId]);
    if (!rowCount) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true });
  } catch (err) { next(err); }
};

exports.createLeadQuote = async (req, res, next) => {
  const { businessId } = req.params;
  const id = req.params.leadId || req.params.id;
  const { description, amount_cents, valid_until } = req.body;
  if (!Number.isSafeInteger(amount_cents) || amount_cents <= 0 || amount_cents > 2000000000) return res.status(400).json({ error: 'A positive amount_cents integer is required' });
  try {
    // WP-052: the lead must belong to this business (no quotes on foreign leads).
    const owned = await pool.query('SELECT 1 FROM business_leads WHERE id=$1 AND business_id=$2', [id, businessId]);
    if (!owned.rows.length) return res.status(404).json({ error: 'Not found' });
    const row = await pool.query(
      `INSERT INTO lead_quotes (lead_id, business_id, description, amount, expires_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [id, businessId, description, amount_cents / 100, valid_until]
    );
    res.status(201).json(row.rows[0]);
  } catch (err) { next(err); }
};
