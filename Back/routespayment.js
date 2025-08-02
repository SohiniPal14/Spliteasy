const express = require('express');
const { validationResult } = require('express-validator');
const { Payment, Group, User, GroupMember, sequelize } = require('./database');
const auth = require('./middlewareauth');
const validationRules = require('./middlewarevalidation');
const { errorResponse, successResponse, updateGroupBalances } = require('./utilshelpers');
const { Op } = require('sequelize');

const router = express.Router();

// @route   POST /api/payments
// @desc    Create a new payment
// @access  Private
router.post('/', auth, validationRules.createPayment, async (req, res) => {
    const transaction = await sequelize.transaction();
    
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const { 
            toUserId, 
            amount, 
            groupId, 
            method = 'other', 
            description, 
            notes,
            date
        } = req.body;

        // Verify group exists and both users are members
        const group = await Group.findByPk(groupId, {
            include: [{
                association: 'members',
                where: { 
                    id: { [Op.in]: [req.user.id, toUserId] }
                },
                attributes: ['id']
            }]
        });

        if (!group || group.members.length !== 2) {
            return errorResponse(res, 404, 'Group not found or users are not members');
        }

        // Prevent self-payment
        if (req.user.id === parseInt(toUserId)) {
            return errorResponse(res, 400, 'Cannot make payment to yourself');
        }

        // Verify recipient exists
        const recipient = await User.findByPk(toUserId);
        if (!recipient) {
            return errorResponse(res, 404, 'Recipient not found');
        }

        // Create payment
        const payment = await Payment.create({
            fromUserId: req.user.id,
            toUserId: parseInt(toUserId),
            amount: parseFloat(amount),
            groupId,
            method,
            description: description || `Payment from ${req.user.name} to ${recipient.name}`,
            notes,
            date: date || new Date(),
            status: 'completed' // In a real app, this might be 'pending' initially
        }, { transaction });

        // Update member balances
        await updateGroupBalances(groupId, { 
            Group, 
            GroupMember, 
            User, 
            Expense: require('../models').Expense, 
            ExpenseSplit: require('../models').ExpenseSplit 
        }, transaction);

        await transaction.commit();

        // Fetch complete payment data
        const completePayment = await Payment.findByPk(payment.id, {
            include: [
                {
                    association: 'fromUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'toUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'group',
                    attributes: ['id', 'name', 'currency']
                }
            ]
        });

        successResponse(res, { payment: completePayment }, 'Payment created successfully');

    } catch (error) {
        await transaction.rollback();
        console.error('Create payment error:', error);
        errorResponse(res, 500, 'Server error while creating payment');
    }
});

// @route   GET /api/payments
// @desc    Get user's payments
// @access  Private
router.get('/', auth, validationRules.validatePagination, async (req, res) => {
    try {
        const { 
            page = 1, 
            limit = 20, 
            groupId, 
            status, 
            startDate, 
            endDate,
            type // 'sent', 'received', or 'all'
        } = req.query;
        
        const offset = (page - 1) * limit;

        // Build where clause
        let whereClause = {};
        
        if (type === 'sent') {
            whereClause.fromUserId = req.user.id;
        } else if (type === 'received') {
            whereClause.toUserId = req.user.id;
        } else {
            whereClause[Op.or] = [
                { fromUserId: req.user.id },
                { toUserId: req.user.id }
            ];
        }
        
        if (groupId) {
            whereClause.groupId = groupId;
        }
        
        if (status) {
            whereClause.status = status;
        }
        
        if (startDate && endDate) {
            whereClause.date = {
                [Op.between]: [new Date(startDate), new Date(endDate)]
            };
        }

        const { count, rows: payments } = await Payment.findAndCountAll({
            where: whereClause,
            include: [
                {
                    association: 'fromUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'toUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'group',
                    attributes: ['id', 'name', 'currency']
                }
            ],
            order: [['createdAt', 'DESC']],
            limit: parseInt(limit),
            offset: parseInt(offset)
        });

        // Add user-specific information
        const paymentsWithUserInfo = payments.map(payment => ({
            ...payment.toJSON(),
            isSentByUser: payment.fromUserId === req.user.id,
            isReceivedByUser: payment.toUserId === req.user.id
        }));

        successResponse(res, {
            payments: paymentsWithUserInfo,
            totalPages: Math.ceil(count / limit),
            currentPage: parseInt(page),
            total: count
        });

    } catch (error) {
        console.error('Get payments error:', error);
        errorResponse(res, 500, 'Server error while fetching payments');
    }
});

// @route   GET /api/payments/:id
// @desc    Get payment details
// @access  Private
router.get('/:id', auth, validationRules.validateId, async (req, res) => {
    try {
        const payment = await Payment.findByPk(req.params.id, {
            include: [
                {
                    association: 'fromUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'toUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'group',
                    attributes: ['id', 'name', 'currency'],
                    include: [{
                        association: 'members',
                        where: { id: req.user.id },
                        attributes: [],
                        required: true
                    }]
                }
            ]
        });

        if (!payment) {
            return errorResponse(res, 404, 'Payment not found or access denied');
        }

        // Check if user is involved in this payment
        const isInvolved = payment.fromUserId === req.user.id || payment.toUserId === req.user.id;
        if (!isInvolved) {
            return errorResponse(res, 403, 'Access denied');
        }

        const paymentWithUserInfo = {
            ...payment.toJSON(),
            isSentByUser: payment.fromUserId === req.user.id,
            isReceivedByUser: payment.toUserId === req.user.id
        };

        successResponse(res, { payment: paymentWithUserInfo });

    } catch (error) {
        console.error('Get payment error:', error);
        errorResponse(res, 500, 'Server error while fetching payment');
    }
});

// @route   PUT /api/payments/:id/status
// @desc    Update payment status
// @access  Private
router.put('/:id/status', auth, [
    ...validationRules.validateId,
    require('express-validator').body('status')
        .isIn(['pending', 'completed', 'cancelled', 'failed'])
        .withMessage('Invalid status')
], async (req, res) => {
    const transaction = await sequelize.transaction();
    
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return errorResponse(res, 400, 'Validation failed', errors.array());
        }

        const { status } = req.body;

        const payment = await Payment.findByPk(req.params.id, {
            include: [{
                association: 'group',
                include: [{
                    association: 'members',
                    where: { id: req.user.id },
                    through: { attributes: ['role'] },
                    required: true
                }]
            }]
        });

        if (!payment) {
            return errorResponse(res, 404, 'Payment not found or access denied');
        }

        // Check permissions: only sender, receiver, or group admin can update status
        const userMember = payment.group.members[0];
        const canUpdate = payment.fromUserId === req.user.id || 
                         payment.toUserId === req.user.id ||
                         userMember.GroupMember.role === 'admin' ||
                         payment.group.createdBy === req.user.id;

        if (!canUpdate) {
            return errorResponse(res, 403, 'Insufficient permissions to update payment status');
        }

        const oldStatus = payment.status;
        
        // Update payment status
        await payment.update({ status }, { transaction });

        // If status changed from/to completed, update balances
        if ((oldStatus !== 'completed' && status === 'completed') ||
            (oldStatus === 'completed' && status !== 'completed')) {
            await updateGroupBalances(payment.groupId, { 
                Group, 
                GroupMember, 
                User, 
                Expense: require('../models').Expense, 
                ExpenseSplit: require('../models').ExpenseSplit 
            }, transaction);
        }

        await transaction.commit();

        // Fetch updated payment
        const updatedPayment = await Payment.findByPk(payment.id, {
            include: [
                {
                    association: 'fromUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'toUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'group',
                    attributes: ['id', 'name', 'currency']
                }
            ]
        });

        successResponse(res, { payment: updatedPayment }, 'Payment status updated successfully');

    } catch (error) {
        await transaction.rollback();
        console.error('Update payment status error:', error);
        errorResponse(res, 500, 'Server error while updating payment status');
    }
});

// @route   DELETE /api/payments/:id
// @desc    Delete payment (only if pending)
// @access  Private
router.delete('/:id', auth, validationRules.validateId, async (req, res) => {
    const transaction = await sequelize.transaction();
    
    try {
        const payment = await Payment.findByPk(req.params.id, {
            include: [{
                association: 'group',
                include: [{
                    association: 'members',
                    where: { id: req.user.id },
                    through: { attributes: ['role'] },
                    required: true
                }]
            }]
        });

        if (!payment) {
            return errorResponse(res, 404, 'Payment not found or access denied');
        }

        // Only allow deletion of pending payments
        if (payment.status !== 'pending') {
            return errorResponse(res, 400, 'Only pending payments can be deleted');
        }

        // Check permissions: only sender or group admin can delete
        const userMember = payment.group.members[0];
        const canDelete = payment.fromUserId === req.user.id || 
                         userMember.GroupMember.role === 'admin' ||
                         payment.group.createdBy === req.user.id;

        if (!canDelete) {
            return errorResponse(res, 403, 'Insufficient permissions to delete payment');
        }

        // Delete payment
        await payment.destroy({ transaction });

        await transaction.commit();

        successResponse(res, {}, 'Payment deleted successfully');

    } catch (error) {
        await transaction.rollback();
        console.error('Delete payment error:', error);
        errorResponse(res, 500, 'Server error while deleting payment');
    }
});

// @route   GET /api/payments/group/:groupId
// @desc    Get all payments for a specific group
// @access  Private
router.get('/group/:groupId', auth, [
    ...validationRules.validateGroupId,
    ...validationRules.validatePagination
], async (req, res) => {
    try {
        const { groupId } = req.params;
        const { page = 1, limit = 20, status, startDate, endDate } = req.query;
        const offset = (page - 1) * limit;

        // Verify user is a member of the group
        const groupMember = await GroupMember.findOne({
            where: { userId: req.user.id, groupId }
        });

        if (!groupMember) {
            return errorResponse(res, 403, 'Access denied');
        }

        // Build where clause
        const whereClause = { groupId };
        
        if (status) {
            whereClause.status = status;
        }
        
        if (startDate && endDate) {
            whereClause.date = {
                [Op.between]: [new Date(startDate), new Date(endDate)]
            };
        }

        const { count, rows: payments } = await Payment.findAndCountAll({
            where: whereClause,
            include: [
                {
                    association: 'fromUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                },
                {
                    association: 'toUser',
                    attributes: ['id', 'name', 'email', 'avatar']
                }
            ],
            order: [['createdAt', 'DESC']],
            limit: parseInt(limit),
            offset: parseInt(offset)
        });

        // Add user-specific information
        const paymentsWithUserInfo = payments.map(payment => ({
            ...payment.toJSON(),
            isSentByUser: payment.fromUserId === req.user.id,
            isReceivedByUser: payment.toUserId === req.user.id
        }));

        // Get payment summary for the group
        const summary = await getPaymentSummary(groupId, req.user.id);

        successResponse(res, {
            payments: paymentsWithUserInfo,
            summary,
            totalPages: Math.ceil(count / limit),
            currentPage: parseInt(page),
            total: count
        });

    } catch (error) {
        console.error('Get group payments error:', error);
        errorResponse(res, 500, 'Server error while fetching group payments');
    }
});

// @route   GET /api/payments/suggestions/:groupId
// @desc    Get payment suggestions for settling debts
// @access  Private
router.get('/suggestions/:groupId', auth, validationRules.validateGroupId, async (req, res) => {
    try {
        const { groupId } = req.params;

        // Verify user is a member of the group
        const group = await Group.findByPk(groupId, {
            include: [{
                association: 'members',
                attributes: ['id', 'name', 'email', 'avatar'],
                through: { attributes: ['balance'] }
            }]
        });

        if (!group) {
            return errorResponse(res, 404, 'Group not found');
        }

        const userMember = group.members.find(member => member.id === req.user.id);
        if (!userMember) {
            return errorResponse(res, 403, 'Access denied');
        }

        // Generate payment suggestions
        const { generatePaymentSuggestions } = require('../utils/helpers');
        const suggestions = generatePaymentSuggestions(group.members);

        // Filter suggestions relevant to the current user
        const userSuggestions = suggestions.filter(suggestion => 
            suggestion.from.id === req.user.id || suggestion.to.id === req.user.id
        );

        successResponse(res, { 
            suggestions: userSuggestions,
            allSuggestions: suggestions 
        });

    } catch (error) {
        console.error('Get payment suggestions error:', error);
        errorResponse(res, 500, 'Server error while generating payment suggestions');
    }
});

// Helper function to get payment summary for a group
async function getPaymentSummary(groupId, userId) {
    const totalPaymentsSent = await Payment.sum('amount', {
        where: { 
            groupId, 
            fromUserId: userId,
            status: 'completed'
        }
    }) || 0;

    const totalPaymentsReceived = await Payment.sum('amount', {
        where: { 
            groupId, 
            toUserId: userId,
            status: 'completed'
        }
    }) || 0;

    const pendingPaymentsSent = await Payment.sum('amount', {
        where: { 
            groupId, 
            fromUserId: userId,
            status: 'pending'
        }
    }) || 0;

    const pendingPaymentsReceived = await Payment.sum('amount', {
        where: { 
            groupId, 
            toUserId: userId,
            status: 'pending'
        }
    }) || 0;

    const paymentCount = await Payment.count({
        where: {
            groupId,
            [Op.or]: [
                { fromUserId: userId },
                { toUserId: userId }
            ]
        }
    });

    return {
        totalPaymentsSent: parseFloat(totalPaymentsSent.toFixed(2)),
        totalPaymentsReceived: parseFloat(totalPaymentsReceived.toFixed(2)),
        netPayments: parseFloat((totalPaymentsReceived - totalPaymentsSent).toFixed(2)),
        pendingPaymentsSent: parseFloat(pendingPaymentsSent.toFixed(2)),
        pendingPaymentsReceived: parseFloat(pendingPaymentsReceived.toFixed(2)),
        paymentCount
    };
}

module.exports = router;