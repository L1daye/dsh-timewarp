const native = require('./hash_rs.node')
module.exports = { hashFiles: native.hashFiles }
