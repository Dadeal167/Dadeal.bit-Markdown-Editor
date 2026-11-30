export const documentTemplates = [
  {
    title: '一道题的题解',
    description: '用题目、思路和完整解答组织一道题。',
    markdown: String.raw`## 题目

求函数 $f(x)=x^2-4x+3$ 的最小值。

## 思路

将二次函数配方，把它写成平方项与常数的和。

## 解答

$$
f(x)=(x-2)^2-1
$$

因此最小值是 $-1$，在 $x=2$ 时取得。

## 回顾

配方可以直接读出顶点，也适用于求二次函数的值域。`,
  },
  {
    title: '一章数学讲义',
    description: '含学习目标、公式、例题和随堂练习。',
    markdown: String.raw`## 学习目标

- 读出二次函数的顶点和对称轴。
- 用函数图像解释最值。

## 核心概念

当 $a\ne0$ 时，$y=a(x-h)^2+k$ 的顶点为 $(h,k)$，对称轴为 $x=h$。

## 例题

求 $y=2(x-1)^2+3$ 的顶点和最小值。

## 随堂练习

1. 将 $y=x^2+6x+8$ 化为顶点式。
2. 讨论 $a<0$ 时图像的开口方向以及函数的最值。`,
  },
  {
    title: '试卷与答案',
    description: '答案和解析已标记，可从「一稿多版」导出学生版或教师版。',
    markdown: String.raw`## 一、填空题

1. 函数 $y=(x+1)^2-4$ 的对称轴是 ______。

<!-- dadealbit:edition answer -->

$x=-1$。

<!-- /dadealbit:edition -->

## 二、解答题

2. 求 $x^2-5x+6=0$ 的所有实数解。

<!-- dadealbit:edition solution -->

因式分解得 $(x-2)(x-3)=0$，所以 $x=2$ 或 $x=3$。

<!-- /dadealbit:edition -->`,
  },
]

export type DocumentTemplate = typeof documentTemplates[number]
