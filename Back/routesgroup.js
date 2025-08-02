const express = require('express');
const { validationResult } = require('express-validator');
const { Group, User, GroupMember, Expense, Payment, sequelize } = require('./database');
const auth = require('./middlewareauth');
const validationRules = require('./middlewarevalidation');
const { errorResponse, successResponse, updateGroupBalances, generatePaymentSuggestions } = require('./utilshelpers');
const { Op } = require('sequelize');

const router = express.Router();

// @route   POST /api/groups
// @desc    Create a new group
// @access  Private
router.post('/', auth, validationRules.createGroup, async (req, res) => {
    const transaction = await sequelize.transaction();
    
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const { name, description, memberEmails = [], currency, groupType } = req.body;

        // Create group
        const group = await Group.create({
            name,
            description,
            createdBy: req.user.id,
            currency: currency || req.user.currency || 'USD',
            groupType: groupType || 'other'
        }, { transaction });

        // Add creator as admin member
        await GroupMember.create({
            userId: req.user.id,
            groupId: group.id,
            balance: 0.00,
            role: 'admin'
        }, { transaction });

        // Find and add other members
        if (memberEmails.length > 0) {
            const users = await User.findAll({ 
                where: { 
                    email: { [Op.in]: memberEmails.map(email => email.toLowerCase()) },
                    isActive: true
                },
                transaction 
            });
            
            const memberPromises = users.map(user => {
                if (user.id !== req.user.id) {
                    return GroupMember.create({
                        userId: user.id,
                        groupId: group.id,
                        balance: 0.00,
                        role: 'member'
                    }, { transaction });
                }
            }).filter(Boolean);

            await Promise.all(memberPromises);
        }

        await transaction.commit();

        // Fetch complete group data
        const completeGroup = await Group.findByPk(group.id, {
            include: [
                {
                    association: 'members',
                    attributes: ['id', 'name', 'email', 'avatar'],
                    through: { attributes: ['balance', 'role', 'joinedAt'] }
                },
                {
                    association: 'creator',
                    attributes: ['id', 'name', 'email']
                }
            ]
        });

        successResponse(res, { group: completeGroup }, 'Group created successfully');

    } catch (error) {
        await transaction.rollback();
        console.error('Create group error:', error);
        errorResponse(res, 500, 'Server error while creating group');
    }
});

// @route   GET /api/groups
// @desc    Get user's groups
// @access  Private
router.get('/', auth, validationRules.validatePagination, async (req, res) => {
    try {
        const { page = 1, limit = 20, search } = req.query;
        const offset = (page - 1) * limit;

        const whereClause = { isActive: true };
        if (search) {
            whereClause.name = { [Op.like]: `%${search}%` };
        }

        const { count, rows: groups } = await Group.findAndCountAll({
            where: whereClause,
            include: [
                {
                    association: 'members',
                    where: { id: req.user.id },
                    attributes: ['id', 'name', 'email', 'avatar'],
                    through: { attributes: ['balance', 'role', 'joinedAt'] }
                },
                {
                    association: 'creator',
                    attributes: ['id', 'name', 'email']
                }
            ],
            order: [['updatedAt', 'DESC']],
            limit: parseInt(limit),
            offset: parseInt(offset)
        });

        // Add member count and recent activity to each group
        const groupsWithStats = await Promise.all(groups.map(async (group) => {
            const memberCount = await GroupMember.count({ where: { groupId: group.id } });
            const recentExpenseCount = await Expense.count({
                where: {
                    groupId: group.id,
                    createdAt: { [Op.gte]: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
                }
            });

            return {
                ...group.toJSON(),
                memberCount,
                recentExpenseCount
            };
        }));

        successResponse(res, { 
            groups: groupsWithStats,
            totalPages: Math.ceil(count / limit),
            currentPage: parseInt(page),
            total: count
        });

    } catch (error) {
        console.error('Get groups error:', error);
        errorResponse(res, 500, 'Server error while fetching groups');
    }
});

// @route   GET /api/groups/:id
// @desc    Get group details with expenses and balances
// @access  Private
router.get('/:id', auth, validationRules.validateId, async (req, res) => {
    try {
        const group = await Group.findByPk(req.params.id, {
            include: [
                {
                    association: 'members',
                    attributes: ['id', 'name', 'email', 'avatar'],
                    through: { attributes: ['balance', 'role', 'joinedAt'] }
                },
                {
                    association: 'creator',
                    attributes: ['id', 'name', 'email']
                }
            ]
        });

        if (!group) {
            return errorResponse(res, 404, 'Group not found');
        }

        // Check if user is a member
        const isMember = group.members.some(member => member.id === req.user.id);
        if (!isMember) {
            return errorResponse(res, 403, 'Access denied');
        }

        // Get recent expenses
        const expenses = await Expense.findAll({
            where: { groupId: group.id },
            include: [
                {
                    association: 'payer',
                    attributes: ['id', 'name', 'email']
                },
                {
                    association: 'splitMembers',
                    attributes: ['id', 'name', 'email'],
                    through: { attributes: ['amount'] }
                }
            ],
            order: [['createdAt', 'DESC']],
            limit: 10
        });

        // Get recent payments
        const payments = await Payment.findAll({
            where: { groupId: group.id },
            include: [
                {
                    association: 'fromUser',
                    attributes: ['id', 'name', 'email']
                },
                {
                    association: 'toUser',
                    attributes: ['id', 'name', 'email']
                }
            ],
            order: [['createdAt', 'DESC']],
            limit: 5
        });

        // Generate payment suggestions
        const suggestions = generatePaymentSuggestions(group.members);

        // Get group statistics
        const stats = await getGroupStatistics(group.id);

        successResponse(res, { 
            group: {
                ...group.toJSON(),
                statistics: stats
            }, 
            expenses, 
            payments,
            paymentSuggestions: suggestions
        });

    } catch (error) {
        console.error('Get group error:', error);
        errorResponse(res, 500, 'Server error while fetching group');
    }
});

// @route   PUT /api/groups/:id
// @desc    Update group
// @access  Private
router.put('/:id', auth, [
    ...validationRules.validateId,
    ...validationRules.updateGroup
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const group = await Group.findByPk(req.params.id, {
            include: [{
                association: 'members',
                where: { id: req.user.id },
                through: { attributes: ['role'] }
            }]
        });
        
        if (!group) {
            return errorResponse(res, 404, 'Group not found');
        }

        // Check if user is a member
        if (!group.members || group.members.length === 0) {
            return errorResponse(res, 403, 'Access denied');
        }

        // Check if user has permission to edit (admin or creator)
        const userMember = group.members[0];
        const canEdit = userMember.GroupMember.role === 'admin' || group.createdBy === req.user.id;
        
        if (!canEdit) {
            return errorResponse(res, 403, 'Only group admins can edit group details');
        }

        // Update group
        const { name, description, currency, groupType, settings } = req.body;
        await group.update({
            ...(name && { name }),
            ...(description !== undefined && { description }),
            ...(currency && { currency }),
            ...(groupType && { groupType }),
            ...(settings && { settings: { ...group.settings, ...settings } })
        });

        // Fetch updated group with all associations
        const updatedGroup = await Group.findByPk(group.id, {
            include: [
                {
                    association: 'members',
                    attributes: ['id', 'name', 'email', 'avatar'],
                    through: { attributes: ['balance', 'role'] }
                },
                {
                    association: 'creator',
                    attributes: ['id', 'name', 'email']
                }
            ]
        });

        successResponse(res, { group: updatedGroup }, 'Group updated successfully');

    } catch (error) {
        console.error('Update group error:', error);
        errorResponse(res, 500, 'Server error while updating group');
    }
});

// @route   POST /api/groups/:id/members
// @desc    Add member to group
// @access  Private
router.post('/:id/members', auth, [
    ...validationRules.validateId,
    ...validationRules.addMember
], async (req, res) => {
    const transaction = await sequelize.transaction();
    
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const group = await Group.findByPk(req.params.id, {
            include: [{
                association: 'members',
                attributes: ['id'],
                through: { attributes: ['role'] }
            }]
        });
        
        if (!group) {
            return errorResponse(res, 404, 'Group not found');
        }

        // Check if user is a member
        const userMember = group.members.find(member => member.id === req.user.id);
        if (!userMember) {
            return errorResponse(res, 403, 'Access denied');
        }

        const { email } = req.body;
        const newUser = await User.findOne({ 
            where: { 
                email: email.toLowerCase(),
                isActive: true
            }
        });

        if (!newUser) {
            return errorResponse(res, 404, 'User not found with this email');
        }

        // Check if user is already a member
        const isAlreadyMember = group.members.some(member => member.id === newUser.id);
        if (isAlreadyMember) {
            return errorResponse(res, 400, 'User is already a member of this group');
        }

        // Add member
        await GroupMember.create({
            userId: newUser.id,
            groupId: group.id,
            balance: 0.00,
            role: 'member'
        }, { transaction });

        await transaction.commit();

        // Fetch updated group
        const updatedGroup = await Group.findByPk(group.id, {
            include: [{
                association: 'members',
                attributes: ['id', 'name', 'email', 'avatar'],
                through: { attributes: ['balance', 'role'] }
            }]
        });

        successResponse(res, { group: updatedGroup }, 'Member added successfully');

    } catch (error) {
        await transaction.rollback();
        console.error('Add member error:', error);
        errorResponse(res, 500, 'Server error while adding member');
    }
});

// @route   DELETE /api/groups/:id/members/:userId
// @desc    Remove member from group
// @access  Private
router.delete('/:id/members/:userId', auth, validationRules.validateId, async (req, res) => {
    const transaction = await sequelize.transaction();
    
    try {
        const { id: groupId, userId } = req.params;

        const group = await Group.findByPk(groupId, {
            include: [{
                association: 'members',
                attributes: ['id'],
                through: { attributes: ['role', 'balance'] }
            }]
        });
        
        if (!group) {
            return errorResponse(res, 404, 'Group not found');
        }

        // Check if requesting user is a member and has permission
        const requestingMember = group.members.find(member => member.id === req.user.id);
        if (!requestingMember) {
            return errorResponse(res, 403, 'Access denied');
        }

        const targetMember = group.members.find(member => member.id === parseInt(userId));
        if (!targetMember) {
            return errorResponse(res, 404, 'Member not found in this group');
        }

        // Check permissions: admin can remove anyone, members can only remove themselves
        const canRemove = requestingMember.GroupMember.role === 'admin' || 
                         req.user.id === parseInt(userId) ||
                         group.createdBy === req.user.id;

        if (!canRemove) {
            return errorResponse(res, 403, 'Insufficient permissions to remove this member');
        }

        // Check if member has outstanding balance
        if (Math.abs(targetMember.GroupMember.balance) > 0.01) {
            return errorResponse(res, 400, 'Cannot remove member with outstanding balance. Please settle debts first.');
        }

        // Cannot remove the last admin
        const adminCount = group.members.filter(m => m.GroupMember.role === 'admin').length;
        if (targetMember.GroupMember.role === 'admin' && adminCount === 1) {
            return errorResponse(res, 400, 'Cannot remove the last admin. Please assign another admin first.');
        }

        // Remove member
        await GroupMember.destroy({
            where: { userId: parseInt(userId), groupId },
            transaction
        });

        await transaction.commit();

        successResponse(res, {}, 'Member removed successfully');

    } catch (error) {
        await transaction.rollback();
        console.error('Remove member error:', error);
        errorResponse(res, 500, 'Server error while removing member');
    }
});

// @route   PUT /api/groups/:id/members/:userId/role
// @desc    Update member role
// @access  Private
router.put('/:id/members/:userId/role', auth, [
    ...validationRules.validateId,
    require('express-validator').body('role').isIn(['admin', 'member']).withMessage('Role must be admin or member')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const { id: groupId, userId } = req.params;
        const { role } = req.body;

        const group = await Group.findByPk(groupId, {
            include: [{
                association: 'members',
                attributes: ['id'],
                through: { attributes: ['role'] }
            }]
        });
        
        if (!group) {
            return errorResponse(res, 404, 'Group not found');
        }

        // Check if requesting user is admin or creator
        const requestingMember = group.members.find(member => member.id === req.user.id);
        if (!requestingMember || 
            (requestingMember.GroupMember.role !== 'admin' && group.createdBy !== req.user.id)) {
            return errorResponse(res, 403, 'Only admins can change member roles');
        }

        const targetMember = group.members.find(member => member.id === parseInt(userId));
        if (!targetMember) {
            return errorResponse(res, 404, 'Member not found in this group');
        }

        // Update role
        await GroupMember.update(
            { role },
            { where: { userId: parseInt(userId), groupId } }
        );

        successResponse(res, {}, 'Member role updated successfully');

    } catch (error) {
        console.error('Update member role error:', error);
        errorResponse(res, 500, 'Server error while updating member role');
    }
});

// @route   POST /api/groups/join/:inviteCode
// @desc    Join group by invite code
// @access  Private
router.post('/join/:inviteCode', auth, async (req, res) => {
    const transaction = await sequelize.transaction();
    
    try {
        const { inviteCode } = req.params;

        const group = await Group.findOne({
            where: { 
                inviteCode: inviteCode.toUpperCase(),
                isActive: true
            },
            include: [{
                association: 'members',
                attributes: ['id']
            }]
        });

        if (!group) {
            return errorResponse(res, 404, 'Invalid invite code');
        }

        // Check if user is already a member
        const isAlreadyMember = group.members.some(member => member.id === req.user.id);
        if (isAlreadyMember) {
            return errorResponse(res, 400, 'You are already a member of this group');
        }

        // Add user to group
        await GroupMember.create({
            userId: req.user.id,
            groupId: group.id,
            balance: 0.00,
            role: 'member'
        }, { transaction });

        await transaction.commit();

        // Fetch complete group data
        const completeGroup = await Group.findByPk(group.id, {
            include: [
                {
                    association: 'members',
                    attributes: ['id', 'name', 'email', 'avatar'],
                    through: { attributes: ['balance', 'role', 'joinedAt'] }
                },
                {
                    association: 'creator',
                    attributes: ['id', 'name', 'email']
                }
            ]
        });

        successResponse(res, { group: completeGroup }, 'Successfully joined group');

    } catch (error) {
        await transaction.rollback();
        console.error('Join group error:', error);
        errorResponse(res, 500, 'Server error while joining group');
    }
});

// @route   DELETE /api/groups/:id
// @desc    Delete/deactivate group
// @access  Private
router.delete('/:id', auth, validationRules.validateId, async (req, res) => {
    const transaction = await sequelize.transaction();
    
    try {
        const group = await Group.findByPk(req.params.id, {
            include: [{
                association: 'members',
                through: { attributes: ['balance', 'role'] }
            }]
        });
        
        if (!group) {
            return errorResponse(res, 404, 'Group not found');
        }

        // Only creator or admin can delete group
        const userMember = group.members.find(member => member.id === req.user.id);
        if (!userMember || 
            (userMember.GroupMember.role !== 'admin' && group.createdBy !== req.user.id)) {
            return errorResponse(res, 403, 'Only group creator or admin can delete the group');
        }

        // Check if there are any outstanding balances
        const hasOutstandingBalances = group.members.some(member => 
            Math.abs(member.GroupMember.balance) > 0.01
        );

        if (hasOutstandingBalances) {
            return errorResponse(res, 400, 'Cannot delete group with outstanding balances. Please settle all debts first.');
        }

        // Soft delete - mark as inactive
        await group.update({ isActive: false }, { transaction });

        await transaction.commit();

        successResponse(res, {}, 'Group deleted successfully');

    } catch (error) {
        await transaction.rollback();
        console.error('Delete group error:', error);
        errorResponse(res, 500, 'Server error while deleting group');
    }
});

// Helper function to get group statistics
async function getGroupStatistics(groupId) {
    const totalExpenses = await Expense.sum('amount', {
        where: { groupId }
    }) || 0;

    const expenseCount = await Expense.count({
        where: { groupId }
    });

    const memberCount = await GroupMember.count({
        where: { groupId }
    });

    const paymentCount = await Payment.count({
        where: { groupId, status: 'completed' }
    });

    // Category breakdown
    const categoryBreakdown = await Expense.findAll({
        attributes: [
            'category',
            [sequelize.fn('SUM', sequelize.col('amount')), 'total'],
            [sequelize.fn('COUNT', sequelize.col('id')), 'count']
        ],
        where: { groupId },
        group: ['category'],
        raw: true
    });

    return {
        totalExpenses: parseFloat(totalExpenses.toFixed(2)),
        expenseCount,
        memberCount,
        paymentCount,
        categoryBreakdown: categoryBreakdown.map(item => ({
            category: item.category,
            total: parseFloat(item.total),
            count: parseInt(item.count)
        }))
    };
}

module.exports = router;
