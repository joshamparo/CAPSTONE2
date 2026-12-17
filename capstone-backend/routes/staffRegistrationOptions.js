const router=require('express').Router();
const requireRole=require('../middleware/requireRole');
const catalog=require('../utils/staffRegistrationCatalog');
const {sendError}=require('../utils/httpErrors');
const {createRateLimiter}=require('../utils/rateLimit');
router.use(requireRole(['admin']));
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.get('/',async(req,res)=>{try{res.json(await catalog.catalog());}catch(error){sendError(res,error,'Unable to load registration options.');}});
for(const [path,kind] of [['/roles','role'],['/specializations','specialization']])router.post(path,createRateLimiter({max:20,key:req=>req.auth.email}),async(req,res)=>{
 try{res.status(201).json(await catalog.add(kind,req.body,req.auth));}catch(error){if(error.code==='P2002'||error.meta?.code==='23505')return res.status(409).json({message:'That option already exists. Refresh the list.'});sendError(res,error,'Unable to save registration option.');}
});
module.exports=router;
