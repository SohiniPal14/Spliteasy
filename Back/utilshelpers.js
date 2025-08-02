const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');

const helpers = {
  // Generate JWT token
  generateToken: (userId) => {
    return jwt.sign(
      { id: userId },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRE || '7d' }
    );
  },

  // Calculate balance for a user in a group
  calculateUserBalance: async (userId, groupId, models) => {
    const { Expense, ExpenseSplit, Payment } = models;
    
    // Get all expenses paid by user in this group
    const paidExpenses = await Expense.sum('amount', {
      where: { paidBy: userId, groupId }
    }) || 0;

    // Get all expense splits for user in this group
    const expenseSplits = await ExpenseSplit.sum('amount', {
      include: [{
        model: Expense,
        as: 'expense',
        where: { groupId },
        attributes: []
      }],
      where: { userId }
    }) || 0;

    // Get payments sent by user in this group
    const paymentsSent = await Payment.sum('amount', {
      where: { 
        fromUserId: userId, 
        groupId,
        status: 'completed'
      }
    }) || 0;

    // Get payments received by user in this group
    const paymentsReceived = await Payment.sum('amount', {
      where: { 
        toUserId: userId, 
        groupId,
        status: 'completed'
      }
    }) || 0;

    // Calculate balance: what user paid - what user owes + payments received - payments sent
    const balance = paidExpenses - expenseSplits + paymentsReceived - paymentsSent;
    
    return parseFloat(balance.toFixed(2));
  },

  // Update all member balances in a group
  updateGroupBalances: async (groupId, models, transaction = null) => {
    const { Group, GroupMember, User } = models;
    
    const group = await Group.findByPk(groupId, {
      include: [{
        association: 'members',
        attributes: ['id']
      }],
      transaction
    });

    if (!group) return;

    // Update balance for each member
    const updatePromises = group.members.map(async (member) => {
      const balance = await helpers.calculateUserBalance(member.id, groupId, models);
      
      return GroupMember.update(
        { balance },
        { 
          where: { userId: member.id, groupId },
          transaction 
        }
      );
    });

    await Promise.all(updatePromises);
  },

  // Generate payment suggestions for a group
  generatePaymentSuggestions: (members) => {
    const suggestions = [];
    
    // Separate creditors (positive balance) and debtors (negative balance)
    const creditors = members.filter(m => m.GroupMember.balance > 0)
      .sort((a, b) => b.GroupMember.balance - a.GroupMember.balance);
    
    const debtors = members.filter(m => m.GroupMember.balance < 0)
      .sort((a, b) => a.GroupMember.balance - b.GroupMember.balance);

    let i = 0, j = 0;
    
    while (i < creditors.length && j < debtors.length) {
      const creditor = creditors[i];
      const debtor = debtors[j];
      
      const creditAmount = creditor.GroupMember.balance;
      const debtAmount = Math.abs(debtor.GroupMember.balance);
      
      const paymentAmount = Math.min(creditAmount, debtAmount);
      
      if (paymentAmount > 0.01) {
        suggestions.push({
          from: debtor,
          to: creditor,
          amount: parseFloat(paymentAmount.toFixed(2))
        });
      }
      
      creditor.GroupMember.balance -= paymentAmount;
      debtor.GroupMember.balance += paymentAmount;
      
      if (creditor.GroupMember.balance <= 0.01) i++;
      if (Math.abs(debtor.GroupMember.balance) <= 0.01) j++;
    }
    
    return suggestions;
  },

  // Format currency
  formatCurrency: (amount, currency = 'USD') => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency
    }).format(amount);
  },

  // Validate email format
  isValidEmail: (email) => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  },

  // Generate random string
  generateRandomString: (length = 8) => {
    return Math.random().toString(36).substring(2, length + 2).toUpperCase();
  },

  // Calculate date range
  getDateRange: (period) => {
    const now = new Date();
    const startDate = new Date();
    
    switch (period) {
      case 'week':
        startDate.setDate(now.getDate() - 7);
        break;
      case 'month':
        startDate.setMonth(now.getMonth() - 1);
        break;
      case 'quarter':
        startDate.setMonth(now.getMonth() - 3);
        break;
      case 'year':
        startDate.setFullYear(now.getFullYear() - 1);
        break;
      default:
        startDate.setMonth(now.getMonth() - 1);
    }
    
    return { startDate, endDate: now };
  },

  // Paginate results
  paginate: (page = 1, limit = 20) => {
    const offset = (page - 1) * limit;
    return { limit: parseInt(limit), offset: parseInt(offset) };
  },

  // Error response helper
  errorResponse: (res, statusCode, message, errors = null) => {
    const response = { message };
    if (errors) response.errors = errors;
    return res.status(statusCode).json(response);
  },

  // Success response helper
  successResponse: (res, data, message = 'Success') => {
    return res.json({ message, ...data });
  }
};

module.exports = helpers;