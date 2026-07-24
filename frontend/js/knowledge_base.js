/**
 * ResearchFlow 知识库与规则字典
 *
 * 本地知识库，为浏览器端科研论文分析工具提供停用词过滤、
 * 章节识别、研究要素抽取、术语解释等规则数据。
 *
 * 所有数据挂载于全局变量 KB，无外部依赖，无网络调用。
 * 编码：UTF-8
 */

var KB = KB || {};

// =========================================================================
// 1. 停用词
// =========================================================================

/**
 * @member KB.stopwords
 * @description 中英文停用词表，用于文本预处理阶段的词汇过滤
 */
KB.stopwords = {

  /** @type {string[]} 中文停用词（≥50） */
  zh: [
    "的", "了", "在", "是", "我", "有", "和", "就", "不", "人",
    "都", "一", "一个", "上", "也", "很", "到", "说", "要", "去",
    "你", "会", "着", "没有", "看", "好", "自己", "这", "他", "她",
    "它", "们", "那", "些", "什么", "如何", "怎么", "为什么", "可以", "因为",
    "所以", "但是", "而且", "或者", "如果", "虽然", "已经", "还", "再", "又",
    "与", "及", "其", "之", "以", "于", "为", "对", "把", "被",
    "从", "向", "比", "让", "将", "而", "则", "等", "吧", "呢",
    "吗", "啊", "哦", "嗯", "呀", "嘛", "啦", "哈", "么", "地",
    "得"
  ],

  /** @type {string[]} 英文停用词（≥80） */
  en: [
    "a", "an", "the", "and", "or", "but", "if", "then", "else", "when",
    "at", "by", "for", "with", "about", "against", "between", "through",
    "during", "before", "after", "above", "below", "to", "from", "up",
    "down", "in", "out", "on", "off", "over", "under", "again", "further",
    "then", "once", "here", "there", "when", "where", "why", "how", "all",
    "both", "each", "few", "more", "most", "other", "some", "such", "no",
    "nor", "not", "only", "own", "same", "so", "than", "too", "very",
    "can", "will", "just", "should", "now", "also", "into", "been", "being",
    "have", "has", "had", "having", "does", "did", "doing", "would", "could",
    "ought", "shall", "may", "might", "must", "need", "dare", "is", "am",
    "are", "was", "were", "be", "it", "its", "this", "that", "these", "those",
    "i", "me", "my", "we", "our", "you", "your", "he", "him", "his",
    "she", "her"
  ]
};

// =========================================================================
// 2. 章节标题模式
// =========================================================================

/**
 * @member KB.sectionPatterns
 * @description 中英文论文常见章节标题的正则表达式，用于自动章节切分
 */
KB.sectionPatterns = {

  /** @type {string[]} 中文章节标题正则 */
  zh: [
    "^(?:\\d+[.．、]\\s*)?摘\\s*要",
    "^(?:\\d+[.．、]\\s*)?引\\s*言",
    "^(?:\\d+[.．、]\\s*)?方法",
    "^(?:\\d+[.．、]\\s*)?实验",
    "^(?:\\d+[.．、]\\s*)?结果",
    "^(?:\\d+[.．、]\\s*)?讨论",
    "^(?:\\d+[.．、]\\s*)?结论",
    "^(?:\\d+[.．、]\\s*)?相关工作",
    "^(?:\\d+[.．、]\\s*)?背景",
    "^(?:\\d+[.．、]\\s*)?局限",
    "^(?:\\d+[.．、]\\s*)?未来工作",
    "^(?:\\d+[.．、]\\s*)?附录",
    "^(?:\\d+[.．、]\\s*)?总结",
    "^(?:\\d+[.．、]\\s*)?概述",
    "^(?:\\d+[.．、]\\s*)?综述",
    "^(?:\\d+[.．、]\\s*)?预备知识",
    "^(?:\\d+[.．、]\\s*)?问题定义",
    "^(?:\\d+[.．、]\\s*)?实验设置",
    "^(?:\\d+[.．、]\\s*)?实验结果",
    "^(?:\\d+[.．、]\\s*)?实现细节"
  ],

  /** @type {string[]} 英文章节标题正则 */
  en: [
    "^(?:\\d+[.]\\s*)?abstract",
    "^(?:\\d+[.]\\s*)?introduction",
    "^(?:\\d+[.]\\s*)?method",
    "^(?:\\d+[.]\\s*)?experiment",
    "^(?:\\d+[.]\\s*)?result",
    "^(?:\\d+[.]\\s*)?discussion",
    "^(?:\\d+[.]\\s*)?conclusion",
    "^(?:\\d+[.]\\s*)?related\\s+work",
    "^(?:\\d+[.]\\s*)?background",
    "^(?:\\d+[.]\\s*)?limitation",
    "^(?:\\d+[.]\\s*)?future\\s+work",
    "^(?:\\d+[.]\\s*)?appendix",
    "^(?:\\d+[.]\\s*)?summary",
    "^(?:\\d+[.]\\s*)?overview",
    "^(?:\\d+[.]\\s*)?survey",
    "^(?:\\d+[.]\\s*)?preliminar",
    "^(?:\\d+[.]\\s*)?problem\\s+definition",
    "^(?:\\d+[.]\\s*)?experimental\\s+setup",
    "^(?:\\d+[.]\\s*)?experimental\\s+result",
    "^(?:\\d+[.]\\s*)?implementation\\s+detail"
  ]
};

// =========================================================================
// 3. 研究目标模式
// =========================================================================

/**
 * @member KB.researchGoalPatterns
 * @description 用于识别论文研究目标/贡献陈述的匹配模式
 */
KB.researchGoalPatterns = {

  /** @type {string[]} 中文研究目标模式 */
  zh: [
    "本文提出",
    "本文研究",
    "本文旨在",
    "本研究",
    "为了解决",
    "针对",
    "目标是",
    "提出了一种",
    "旨在",
    "我们提出",
    "我们研究"
  ],

  /** @type {string[]} 英文研究目标模式 */
  en: [
    "we propose",
    "we present",
    "we investigate",
    "we aim to",
    "this paper proposes",
    "this work addresses",
    "our goal is",
    "we introduce",
    "this study",
    "we explore",
    "the objective is"
  ]
};

// =========================================================================
// 4. 方法模式
// =========================================================================

/**
 * @member KB.methodPatterns
 * @description 用于识别论文中方法描述关键词的匹配模式
 */
KB.methodPatterns = {

  /** @type {string[]} 中文方法模式 */
  zh: [
    "基于",
    "通过",
    "利用",
    "采用",
    "使用",
    "方法",
    "算法",
    "模型",
    "框架",
    "架构",
    "网络",
    "策略"
  ],

  /** @type {string[]} 英文方法模式 */
  en: [
    "based on",
    "using",
    "via",
    "by means of",
    "approach",
    "method",
    "algorithm",
    "model",
    "framework",
    "architecture",
    "network",
    "strategy",
    "propose"
  ]
};

// =========================================================================
// 5. 序列/因果模式
// =========================================================================

/**
 * @member KB.sequencePatterns
 * @description 用于识别论文中顺序/因果关系的连接词模式
 */
KB.sequencePatterns = {

  /** @type {string[]} 中文序列/因果模式 */
  zh: [
    "首先",
    "然后",
    "随后",
    "接着",
    "最后",
    "之前",
    "之后",
    "从而",
    "进而",
    "因此"
  ],

  /** @type {string[]} 英文序列/因果模式 */
  en: [
    "first",
    "then",
    "next",
    "subsequently",
    "finally",
    "followed by",
    "based on",
    "after",
    "before",
    "therefore",
    "consequently",
    "as a result"
  ]
};

// =========================================================================
// 6. 输入模式
// =========================================================================

/**
 * @member KB.inputPatterns
 * @description 用于识别论文中输入相关术语的匹配模式
 */
KB.inputPatterns = {

  /** @type {string[]} 中文输入模式 */
  zh: [
    "输入",
    "给定",
    "已知",
    "数据集",
    "训练数据",
    "观测",
    "采样"
  ],

  /** @type {string[]} 英文输入模式 */
  en: [
    "input",
    "given",
    "dataset",
    "training data",
    "observation",
    "sample",
    "feature"
  ]
};

// =========================================================================
// 7. 输出模式
// =========================================================================

/**
 * @member KB.outputPatterns
 * @description 用于识别论文中输出相关术语的匹配模式
 */
KB.outputPatterns = {

  /** @type {string[]} 中文输出模式 */
  zh: [
    "输出",
    "预测",
    "生成",
    "结果",
    "估计",
    "分类",
    "检测"
  ],

  /** @type {string[]} 英文输出模式 */
  en: [
    "output",
    "prediction",
    "generation",
    "result",
    "estimate",
    "classification",
    "detection"
  ]
};

// =========================================================================
// 8. 参数名称模式
// =========================================================================

/**
 * @member KB.parameterNames
 * @description 用于识别论文中常见超参数/配置参数的匹配模式
 * 每项包含 pattern（正则字符串）和 label（展示名称）
 */
KB.parameterNames = {

  /** @type {{pattern: string, label: string, canonicalName: string}[]} 中文参数名称模式 */
  zh: [
    { pattern: "学习率", label: "学习率 (Learning Rate)", canonicalName: "learning_rate" },
    { pattern: "批大小|批次大小|批量", label: "批大小 (Batch Size)", canonicalName: "batch_size" },
    { pattern: "训练轮数|迭代次数|epoch", label: "训练轮数 (Epochs)", canonicalName: "epochs" },
    { pattern: "隐藏层维度|隐藏层大小|隐藏维度", label: "隐藏层维度 (Hidden Size)", canonicalName: "hidden_size" },
    { pattern: "潜在维度|隐空间维度|潜变量维度", label: "潜在维度 (Latent Dimension)", canonicalName: "latent_dimension" },
    { pattern: "嵌入维度|词向量维度|embedding", label: "嵌入维度 (Embedding Dimension)", canonicalName: "embedding_dimension" },
    { pattern: "序列长度|序列最大长度", label: "序列长度 (Sequence Length)", canonicalName: "sequence_length" },
    { pattern: "图像分辨率|输入分辨率", label: "图像分辨率 (Image Resolution)", canonicalName: "image_resolution" },
    { pattern: "参数量|模型参数数", label: "参数量 (Number of Parameters)", canonicalName: "num_parameters" },
    { pattern: "温度|temperature", label: "温度 (Temperature)", canonicalName: "temperature" },
    { pattern: "折扣因子|衰减因子|gamma", label: "折扣因子 (Discount Factor)", canonicalName: "discount_factor" }
  ],

  /** @type {{pattern: string, label: string, canonicalName: string}[]} 英文参数名称模式 */
  en: [
    { pattern: "learning\\s*rate", label: "Learning Rate", canonicalName: "learning_rate" },
    { pattern: "batch\\s*size", label: "Batch Size", canonicalName: "batch_size" },
    { pattern: "epochs?\\b|training\\s*epochs?", label: "Epochs", canonicalName: "epochs" },
    { pattern: "hidden\\s*size|hidden\\s*dim", label: "Hidden Size", canonicalName: "hidden_size" },
    { pattern: "latent\\s*dim(?:ension)?\\b", label: "Latent Dimension", canonicalName: "latent_dimension" },
    { pattern: "embedding\\s*dim", label: "Embedding Dimension", canonicalName: "embedding_dimension" },
    { pattern: "sequence\\s*length|max\\s*len", label: "Sequence Length", canonicalName: "sequence_length" },
    { pattern: "image\\s*resolution|input\\s*resolution", label: "Image Resolution", canonicalName: "image_resolution" },
    { pattern: "number\\s*of\\s*parameters|param\\s*count", label: "Number of Parameters", canonicalName: "num_parameters" },
    { pattern: "temperature", label: "Temperature", canonicalName: "temperature" },
    { pattern: "discount\\s*factor|gamma", label: "Discount Factor", canonicalName: "discount_factor" }
  ]
};

// =========================================================================
// 9. 评估指标模式
// =========================================================================

/**
 * @member KB.metricNames
 * @description 用于识别论文中评估指标的匹配模式
 * 每项包含 pattern（正则字符串）和 label（展示名称）
 */
KB.metricNames = {

  /** @type {{pattern: string, label: string}[]} 中文评估指标模式 */
  zh: [
    { pattern: "准确率|精度", label: "准确率 (Accuracy)" },
    { pattern: "精确率|查准率", label: "精确率 (Precision)" },
    { pattern: "召回率|查全率", label: "召回率 (Recall)" },
    { pattern: "F1|F1值|F1分数", label: "F1 Score" },
    { pattern: "AUC", label: "AUC" },
    { pattern: "mAP|平均精度均值", label: "mAP" },
    { pattern: "IoU|交并比", label: "IoU" },
    { pattern: "BLEU", label: "BLEU" },
    { pattern: "ROUGE", label: "ROUGE" },
    { pattern: "均方误差|MSE", label: "均方误差 (MSE)" },
    { pattern: "均方根误差|RMSE", label: "均方根误差 (RMSE)" },
    { pattern: "峰值信噪比|PSNR", label: "PSNR" },
    { pattern: "结构相似性|SSIM", label: "SSIM" },
    { pattern: "成功率", label: "成功率 (Success Rate)" },
    { pattern: "奖励|回报", label: "奖励 (Reward)" }
  ],

  /** @type {{pattern: string, label: string}[]} 英文评估指标模式 */
  en: [
    { pattern: "accuracy", label: "Accuracy" },
    { pattern: "precision", label: "Precision" },
    { pattern: "recall", label: "Recall" },
    { pattern: "F1", label: "F1 Score" },
    { pattern: "AUC", label: "AUC" },
    { pattern: "mAP", label: "mAP" },
    { pattern: "IoU", label: "IoU" },
    { pattern: "BLEU", label: "BLEU" },
    { pattern: "ROUGE", label: "ROUGE" },
    { pattern: "MSE|mean\\s*squared\\s*error", label: "MSE" },
    { pattern: "RMSE|root\\s*mean\\s*squared\\s*error", label: "RMSE" },
    { pattern: "PSNR", label: "PSNR" },
    { pattern: "SSIM", label: "SSIM" },
    { pattern: "success\\s*rate", label: "Success Rate" },
    { pattern: "reward", label: "Reward" }
  ]
};

// =========================================================================
// 10. 结果比较模式
// =========================================================================

/**
 * @member KB.resultComparisonPatterns
 * @description 用于识别论文中结果比较/性能优越表述的匹配模式
 */
KB.resultComparisonPatterns = {

  /** @type {string[]} 中文结果比较模式 */
  zh: [
    "优于",
    "超过",
    "提升",
    "提高",
    "降低了",
    "改善",
    "最好",
    "最佳",
    "超越"
  ],

  /** @type {string[]} 英文结果比较模式 */
  en: [
    "outperform",
    "surpass",
    "improve",
    "better than",
    "exceed",
    "achieve",
    "superior",
    "state-of-the-art",
    "SOTA"
  ]
};

// =========================================================================
// 11. 局限性模式
// =========================================================================

/**
 * @member KB.limitationPatterns
 * @description 用于识别论文中局限性/不足表述的匹配模式
 */
KB.limitationPatterns = {

  /** @type {string[]} 中文局限性模式 */
  zh: [
    "局限",
    "不足",
    "缺陷",
    "限制",
    "缺乏",
    "未能",
    "无法",
    "受限于",
    "缺点",
    "问题"
  ],

  /** @type {string[]} 英文局限性模式 */
  en: [
    "limitation",
    "constraint",
    "shortcoming",
    "weakness",
    "fail to",
    "unable to",
    "limited by",
    "disadvantage",
    "drawback"
  ]
};

// =========================================================================
// 12. 未来工作模式
// =========================================================================

/**
 * @member KB.futureWorkPatterns
 * @description 用于识别论文中未来工作/展望表述的匹配模式
 */
KB.futureWorkPatterns = {

  /** @type {string[]} 中文未来工作模式 */
  zh: [
    "未来工作",
    "下一步",
    "后续研究",
    "未来方向",
    "进一步",
    "展望",
    "未来将"
  ],

  /** @type {string[]} 英文未来工作模式 */
  en: [
    "future work",
    "next step",
    "future direction",
    "further research",
    "we plan to",
    "future study"
  ]
};

// =========================================================================
// 13. 技术术语
// =========================================================================

/**
 * @member KB.technicalTerms
 * @description AI/ML/DL/RL/世界模型/机器人/自动驾驶领域核心术语词典
 * 每项包含 definition（定义）和 prerequisites（前置知识列表）
 */
KB.technicalTerms = {

  "VAE": {
    definition: "变分自编码器，一种基于变分推断的生成模型，通过编码器将输入映射到潜在分布并从中采样解码生成",
    prerequisites: ["概率分布", "变分推断", "重参数化"]
  },

  "Transformer": {
    definition: "基于自注意力机制的序列建模架构，支持并行计算，广泛用于NLP和视觉任务",
    prerequisites: ["注意力机制", "位置编码", "序列建模"]
  },

  "GAN": {
    definition: "生成对抗网络，由生成器和判别器对抗训练的生成模型框架",
    prerequisites: ["博弈论", "梯度优化", "生成模型"]
  },

  "CNN": {
    definition: "卷积神经网络，利用卷积运算提取局部特征的深度学习架构",
    prerequisites: ["卷积运算", "池化", "特征提取"]
  },

  "RNN": {
    definition: "循环神经网络，通过隐藏状态递归处理序列数据的网络结构",
    prerequisites: ["序列建模", "反向传播", "梯度消失"]
  },

  "LSTM": {
    definition: "长短期记忆网络，通过门控机制缓解梯度消失的RNN变体",
    prerequisites: ["RNN", "门控机制", "梯度消失"]
  },

  "GRU": {
    definition: "门控循环单元，LSTM的简化变体，合并遗忘门和输入门为更新门",
    prerequisites: ["RNN", "LSTM", "门控机制"]
  },

  "Attention": {
    definition: "注意力机制，根据查询与键的相似度对值进行加权聚合的机制",
    prerequisites: ["序列建模", "softmax", "点积"]
  },

  "RL": {
    definition: "强化学习，智能体通过与环境交互获得奖励信号并优化策略的学习范式",
    prerequisites: ["MDP", "策略", "奖励函数"]
  },

  "MDP": {
    definition: "马尔可夫决策过程，由状态、动作、转移概率、奖励函数和折扣因子构成的序贯决策数学框架",
    prerequisites: ["马尔可夫性质", "概率论", "优化理论"]
  },

  "PPO": {
    definition: "近端策略优化，通过裁剪目标函数限制策略更新幅度的强化学习算法",
    prerequisites: ["策略梯度", "信赖域", "优势函数"]
  },

  "SAC": {
    definition: "软演员-评论家，基于最大熵强化学习框架的off-policy算法",
    prerequisites: ["演员-评论家", "最大熵", "重放缓冲区"]
  },

  "DQN": {
    definition: "深度Q网络，使用神经网络近似Q函数的值函数强化学习算法",
    prerequisites: ["Q学习", "经验回放", "目标网络"]
  },

  "World Model": {
    definition: "世界模型，学习环境动态转移函数的预测模型，用于规划或想象增强",
    prerequisites: ["状态空间模型", "潜在空间", "RL"]
  },

  "RSSM": {
    definition: "循环状态空间模型，结合确定性循环路径与随机性转移的世界模型核心组件",
    prerequisites: ["世界模型", "VAE", "RNN"]
  },

  "Encoder": {
    definition: "编码器，将高维输入映射到低维潜在表示的神经网络模块",
    prerequisites: ["神经网络", "降维", "特征提取"]
  },

  "Decoder": {
    definition: "解码器，将低维潜在表示还原或映射到目标空间的神经网络模块",
    prerequisites: ["神经网络", "上采样", "生成模型"]
  },

  "Latent Space": {
    definition: "潜在空间，数据经编码器映射后所处的低维表示空间",
    prerequisites: ["编码器", "降维", "流形学习"]
  },

  "Policy": {
    definition: "策略，在强化学习中定义给定状态下动作选择概率的函数",
    prerequisites: ["MDP", "条件概率", "策略梯度"]
  },

  "Reward Function": {
    definition: "奖励函数，定义智能体在环境中执行动作后获得即时反馈信号的函数",
    prerequisites: ["MDP", "优化目标", "RL"]
  },

  "Value Function": {
    definition: "值函数，估计从某状态出发按特定策略行动所获期望累积奖励的函数",
    prerequisites: ["MDP", "贝尔曼方程", "RL"]
  },

  "MCTS": {
    definition: "蒙特卡洛树搜索，通过模拟构建搜索树并结合UCB选择最优动作的规划算法",
    prerequisites: ["蒙特卡洛方法", "树搜索", "UCB"]
  },

  "Sim2Real": {
    definition: "仿真到真实迁移，将仿真环境中学习到的策略迁移到真实物理世界的技朮",
    prerequisites: ["域适应", "RL", "仿真环境"]
  },

  "Domain Adaptation": {
    definition: "域适应，将源域上训练的模型适配到目标域的迁移学习方法",
    prerequisites: ["迁移学习", "分布差异", "特征对齐"]
  },

  "Transfer Learning": {
    definition: "迁移学习，将一个任务或域上学到的知识迁移到另一任务或域的方法",
    prerequisites: ["预训练", "微调", "特征提取"]
  },

  "Diffusion Model": {
    definition: "扩散模型，通过逐步去噪过程生成数据的概率生成模型",
    prerequisites: ["随机过程", "变分推断", "去噪"]
  },

  "Tokenization": {
    definition: "分词/标记化，将原始文本切分为子词或字符级别标记序列的预处理步骤",
    prerequisites: ["子词分割", "BPE", "词表"]
  }
};

// =========================================================================
// 14. 世界模型合成演示材料
// =========================================================================

/**
 * @member KB.WORLD_MODEL_EXAMPLE
 * @description 用于验证规则解析功能的合成演示材料。
 * 本文本为虚构内容，不代表任何真实论文，不含真实作者或机构信息。
 */
KB.WORLD_MODEL_EXAMPLE = [
  "【合成演示材料——用于验证规则解析功能，非真实论文】",
  "",
  "摘要",
  "本文提出了一种基于循环状态空间模型的世界模型框架，旨在提升智能体在复杂环境中",
  "的规划与决策能力。我们研究了一种将确定性循环路径与随机性潜在转移相结合的方法，",
  "通过利用变分自编码器对高维观测进行压缩编码，进而采用基于模型的强化学习策略在",
  "潜在空间中进行高效规划。实验结果表明，该方法在连续控制任务上优于现有基线方法，",
  "均方误差降低至0.023，任务成功率提升至87.5%。",
  "",
  "引言",
  "世界模型是近年来基于模型的强化学习领域的重要研究方向。智能体通过学习环境的",
  "动态转移函数，可以在潜在空间中想象未来状态，从而减少与真实环境的交互次数。针对",
  "现有世界模型在高维观测空间中建模精度不足的问题，本文提出了一种基于循环状态空间",
  "模型（RSSM）的改进框架。本研究旨在通过引入多尺度潜在表示和时序一致性约束，提升",
  "世界模型对复杂动态环境的预测能力。我们提出的方法在保持计算效率的同时，显著改善",
  "了长期预测的稳定性。",
  "",
  "方法",
  "本文提出的框架包含三个核心模块。首先，采用卷积编码器将高维图像观测压缩为低维",
  "潜在表示，利用重参数化技巧实现端到端训练。然后，循环状态空间模型在潜在空间中",
  "建模环境的动态转移过程，通过确定性循环路径保持时序依赖关系，同时引入随机性潜在",
  "变量捕捉环境的不确定性。随后，基于潜在空间中的想象轨迹，使用蒙特卡洛树搜索进行",
  "规划，从而选择最优动作。最后，解码器将预测的潜在状态还原为图像观测，用于可视化",
  "和验证预测质量。整个模型通过联合优化重建损失、KL散度损失和奖励预测损失进行",
  "端到端训练。",
  "",
  "实验设置",
  "我们在六个连续控制基准任务上评估了所提方法。输入为64×64像素的图像观测序列，",
  "给定训练数据包含每条轨迹200个时间步的观测-动作对。采样频率为每秒30帧。主要",
  "超参数配置如下：学习率为3e-4，批大小为256，潜在维度为32，训练轮数为500。编码器",
  "采用4层卷积网络，隐藏层维度为256。奖励预测器和值函数均使用两层全连接网络，嵌入",
  "维度为128。折扣因子设为0.99。所有实验在单块GPU上完成，参数量约为1.2M。",
  "",
  "结果",
  "实验结果表明，所提方法在所有基准任务上均优于对比方法。在预测精度方面，均方误差",
  "（MSE）为0.023，较基线方法降低了15.3%。在任务性能方面，平均成功率提升至87.5%，",
  "超过次优方法4.2个百分点。在长期预测稳定性测试中，50步后的结构相似性（SSIM）达到",
  "0.81。在部分可观测场景下，精确率为0.91，召回率为0.88，F1分数为0.89。消融实验",
  "进一步表明，确定性循环路径对预测精度贡献最大，移除后MSE升高至0.041。",
  "",
  "局限",
  "尽管所提方法取得了较好结果，仍存在若干局限。首先，当前模型对剧烈视角变化的",
  "适应能力不足，在相机快速移动场景下预测质量明显下降。其次，模型缺乏对罕见事件的",
  "建模能力，在分布外输入上未能生成合理的预测。此外，受限于计算资源，我们未能在大",
  "规模真实世界数据集上验证方法的泛化性。模型推理速度也是一个缺点，当前无法满足",
  "实时控制的需求。",
  "",
  "结论",
  "本文提出了一种基于循环状态空间模型的世界模型框架，通过确定性-随机性混合转移",
  "建模提升了智能体的规划能力。实验验证了方法在连续控制任务上的有效性。未来工作将",
  "从以下方面展开：首先，进一步研究多视角融合策略以提升视角鲁棒性；其次，后续研究",
  "将探索大规模真实场景下的Sim2Real迁移；此外，未来方向还包括结合扩散模型提升生成",
  "质量，以及优化推理速度以满足实时性要求。我们计划在自动驾驶和机器人操作等实际",
  "场景中进一步验证方法的有效性。"
].join("\n");
