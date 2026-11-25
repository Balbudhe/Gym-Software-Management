const express = require('express');
const { auth } = require('../middleware/authMiddleware');
const { tenant } = require('../middleware/tenantMiddleware');
const { branchScope } = require('../middleware/branchMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');
const controller = require('../controllers/alertController');

const router = express.Router();
router.use(auth, tenant, branchScope, requireRole('OWNER'));

router.get('/audiences', controller.listAudiences);
router.get('/members', controller.listMembers);
router.get('/templates', controller.listTemplates);
router.post('/send', controller.sendAlert);
router.get('/campaigns', controller.listCampaigns);
router.get('/campaigns/:id', controller.getCampaign);

module.exports = router;
