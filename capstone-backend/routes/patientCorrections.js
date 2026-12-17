const router=require('express').Router();
const requireRole=require('../middleware/requireRole');
const corrections=require('../utils/patientProfileCorrections');
const {createRateLimiter}=require('../utils/rateLimit');
router.use(requireRole(['admin','staff']));
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.get('/',corrections.listForStaff);
router.post('/:id/review',createRateLimiter({max:60}),corrections.review);
module.exports=router;
